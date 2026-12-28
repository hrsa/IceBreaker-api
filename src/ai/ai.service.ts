import { Injectable, Logger } from "@nestjs/common";
import { getErrorMessage, getErrorStack } from "../common/utils/error.utils";
import OpenAI from "openai";
import { ConfigService } from "@nestjs/config";
import { z } from "zod";
import { CategoriesService } from "../categories/categories.service";
import { CardsService } from "../cards/cards.service";
import { AppLanguage, languageMap } from "../common/constants/app-language.enum";
import { GameGenerationStoreService } from "./game-generation-store.service";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { GameGenerationCompletedEvent } from "./events/game-generation-completed.event";
import * as path from "node:path";
import * as fs from "node:fs";
import { KONTORKA_PROMPT } from "./prompts/kontorka-prompt";
import { applyKontorkaStresses } from "./kontorka-stresses";

export class GreetingSynthesisError extends Error {
  constructor(
    message: string,
    public readonly greetingText: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "GreetingSynthesisError";
  }
}

export class KontorkaSynthesisError extends Error {
  constructor(
    message: string,
    public readonly rewrittenText: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "KontorkaSynthesisError";
  }
}

function stripMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}]/gu, "")
    .replace(/\uFE0F/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

const DEFAULT_TTS_VOICES: Record<AppLanguage, string> = {
  [AppLanguage.ENGLISH]: "voice_1787",
  [AppLanguage.RUSSIAN]: "voice_3132",
  [AppLanguage.FRENCH]: "fr_marie_happy",
  [AppLanguage.ITALIAN]: "voice_482",
};

const KONTORKA_VOICE_ID = "01a2bcf5-42e5-74bc-8061-2858441b768a";
const KONTORKA_EXPRESSIVENESS = 4.0;
const MAX_TTS_INPUT_LENGTH = 4000;
const KONTORKA_MOODS = [
  "amused",
  "angry",
  "anxious",
  "apologetic",
  "assertive",
  "bored",
  "calm",
  "confident",
  "confused",
  "curious",
  "determined",
  "disappointed",
  "disgusted",
  "excited",
  "frustrated",
  "happy",
  "playful",
  "proud",
  "reflective",
  "resigned",
  "sad",
  "sarcastic",
  "skeptical",
  "somber",
  "surprised",
  "tense",
  "tired",
  "urgent",
  "wistful",
];

@Injectable()
export class AIService {
  private readonly openai: OpenAI;
  private readonly mistralBaseUrl: string;
  private readonly storageDir: string;
  private readonly logger = new Logger(AIService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly gameGenerationStore: GameGenerationStoreService,
    private readonly categoriesService: CategoriesService,
    private readonly cardsService: CardsService,
    private eventEmitter: EventEmitter2
  ) {
    this.mistralBaseUrl = this.configService.get<string>("MISTRAL_BASE_URL") ?? "https://api.mistral.ai/v1";
    this.storageDir = this.configService.get<string>("STORAGE_DIR") ?? path.join(process.cwd(), "storage");
    fs.mkdirSync(this.storageDir, { recursive: true });
    this.openai = new OpenAI({
      apiKey: this.configService.get<string>("MISTRAL_API_KEY"),
      baseURL: this.mistralBaseUrl,
    });
  }

  private get translationModel(): string {
    return this.configService.get<string>("AI_TRANSLATION_MODEL") ?? "mistral-medium-latest";
  }

  private get greetingModel(): string {
    return this.configService.get<string>("AI_GREETING_MODEL") ?? "mistral-small-2603";
  }

  private get gameModel(): string {
    return this.configService.get<string>("AI_GAME_MODEL") ?? "mistral-large-2512";
  }

  private get ttsModel(): string {
    return this.configService.get<string>("AI_TTS_MODEL") ?? "voxtral-mini-tts-3-1";
  }

  private get kontorkaModel(): string {
    return this.configService.get<string>("AI_KONTORKA_MODEL") ?? "mistral-5-flash";
  }

  async translateText(text: string, targetLanguage: string): Promise<string> {
    const systemPromptTemplate = Buffer.from(this.configService.getOrThrow<string>("TRANSLATION_PROMPT"), "base64").toString("ascii");

    const systemPrompt = systemPromptTemplate.replace("{{LANGUAGE}}", targetLanguage);

    try {
      const response = await this.openai.chat.completions.create({
        model: this.translationModel,
        messages: [
          {
            role: "system",
            content: systemPrompt,
          },
          {
            role: "user",
            content: text,
          },
        ],
        temperature: 0.3,
      });
      return response.choices[0].message.content!.trim();
    } catch (error) {
      this.logger.error(`Translation error: ${getErrorMessage(error)}`, getErrorStack(error));
      throw new Error(`Failed to translate text: ${getErrorMessage(error)}`, { cause: error });
    }
  }

  async getGreeting(name: string, language: AppLanguage) {
    const promptTemplate = Buffer.from(this.configService.getOrThrow<string>("GREETING_PROMPT"), "base64").toString("ascii");

    let prompt = promptTemplate.replace("{{NAME}}", name);
    prompt = prompt.replace("{{LANGUAGE}}", languageMap[language]);

    const response = await this.openai.chat.completions.create({
      model: this.greetingModel,
      messages: [
        {
          role: "system",
          content: prompt,
        },
      ],
    });
    return response.choices[0].message.content;
  }

  async sayHello(name: string, language: AppLanguage): Promise<string> {
    let input = await this.getGreeting(name, language);

    if (!input) {
      switch (language) {
        case AppLanguage.ENGLISH:
          input = `Hello, ${name}! It's been so long since we played!`;
          break;
        case AppLanguage.FRENCH:
          input = `Salut, ${name}! Cela faisait si longtemps qu'on n'avait pas joué !`;
          break;
        case AppLanguage.ITALIAN:
          input = `Ciao, ${name}! È passato così tanto tempo da quando abbiamo giocato!`;
          break;
        default:
          input = `Привет, ${name}! Как давно мы не играли!`;
          break;
      }
    }

    try {
      const audioBuffer = await this.synthesizeSpeech(input, language);

      const filename = `Hello-${name}-${Date.now()}.ogg`;
      const tempFilePath = path.join(this.storageDir, filename);
      fs.writeFileSync(tempFilePath, audioBuffer);
      return tempFilePath;
    } catch (error) {
      throw new GreetingSynthesisError(`Failed to synthesize greeting audio for ${name}: ${getErrorMessage(error)}`, input, {
        cause: error,
      });
    }
  }

  async kontorka(text: string, mood = ""): Promise<string> {
    const rewritten = await this.rewriteKontorka(text);
    const input = applyKontorkaStresses(rewritten.length > MAX_TTS_INPUT_LENGTH ? rewritten.slice(0, MAX_TTS_INPUT_LENGTH) : rewritten);
    // Recognized moods get an emotion tag; anything else stays neutral (no tag).
    const styleTag = KONTORKA_MOODS.includes(mood) ? `[emotion=${mood}]` : "";

    try {
      const audioBuffer = await this.synthesizeSpeech(input, AppLanguage.RUSSIAN, {
        voiceId: KONTORKA_VOICE_ID,
        expressiveness: KONTORKA_EXPRESSIVENESS,
        styleTag,
      });

      const filename = `Kontorka-${Date.now()}.ogg`;
      const tempFilePath = path.join(this.storageDir, filename);
      fs.writeFileSync(tempFilePath, audioBuffer);
      return tempFilePath;
    } catch (error) {
      throw new KontorkaSynthesisError(`Failed to synthesize kontorka audio: ${getErrorMessage(error)}`, rewritten, {
        cause: error,
      });
    }
  }

  private async rewriteKontorka(text: string): Promise<string> {
    const response = await this.openai.chat.completions.create({
      model: this.kontorkaModel,
      messages: [
        { role: "system", content: KONTORKA_PROMPT },
        { role: "user", content: text },
      ],
    });
    // Reasoning models return content as an array of parts (thinking + text).
    const content = response.choices[0].message.content as unknown as string | Array<{ type: string; text?: string }> | null;
    const rewritten = (
      Array.isArray(content)
        ? content
            .filter(part => part.type === "text")
            .map(part => part.text ?? "")
            .join("")
        : content
    )?.trim();
    if (!rewritten) {
      throw new Error("Kontorka rewrite returned empty content");
    }
    return rewritten;
  }

  private getVoiceForLanguage(language: AppLanguage): string {
    return this.configService.get<string>(`AI_TTS_VOICE_${language.toUpperCase()}`) ?? DEFAULT_TTS_VOICES[language];
  }

  private async synthesizeSpeech(
    text: string,
    language: AppLanguage,
    options: { voiceId?: string; expressiveness?: number; styleTag?: string } = {}
  ): Promise<Buffer> {
    const styleTag = options.styleTag ?? this.configService.get<string>("AI_TTS_STYLE_TAG") ?? "[emotion=happy]";
    const response = await fetch(`${this.mistralBaseUrl}/audio/speech`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.configService.get<string>("MISTRAL_API_KEY")}`,
        "Content-Type": "application/json",
        // The org opted out of Mistral's input moderation for speech generation.
        "x-mistral-bypass-guardrails": "true",
      },
      body: JSON.stringify({
        model: this.ttsModel,
        input: styleTag ? `${styleTag} ${stripMarkdown(text)}` : stripMarkdown(text),
        voice_id: options.voiceId ?? this.getVoiceForLanguage(language),
        ...(options.expressiveness !== undefined ? { expressiveness: options.expressiveness } : {}),
        response_format: "opus",
      }),
    });
    if (!response.ok) {
      throw new Error(`Mistral speech request failed with status ${response.status}: ${await response.text()}`);
    }
    const payload = (await response.json()) as { audio_data?: string };
    if (!payload.audio_data) {
      throw new Error("Mistral speech response did not contain audio_data");
    }
    return Buffer.from(payload.audio_data, "base64");
  }

  private async generateNewGameData(description: string, cardsData: string) {
    const Game = z.object({
      name_en: z.string(),
      description_en: z.string(),
      cards: z.array(
        z.object({
          question_en: z.string(),
        })
      ),
    });
    const systemPrompt = Buffer.from(this.configService.getOrThrow<string>("GAME_GENERATION_PROMPT"), "base64").toString("ascii");

    const prompt = systemPrompt + cardsData;
    try {
      const response = await this.openai.chat.completions.create({
        model: this.gameModel,
        messages: [
          { role: "system", content: prompt },
          { role: "user", content: description },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "game",
            strict: true,
            schema: z.toJSONSchema(Game),
          },
        },
      });
      const content = response.choices[0].message.content;
      const parsed = Game.parse(JSON.parse(content ?? "null"));
      this.logger.log(`Generated game: ${JSON.stringify(parsed)}`);
      return parsed;
    } catch (e) {
      throw new Error(getErrorMessage(e), { cause: e });
    }
  }

  async createCustomGame(description: string, userId: string) {
    const requestId = await this.gameGenerationStore.createTask(userId, description);

    void this.generateGame(requestId, description, userId);

    return {
      requestId,
      status: "processing",
      message: "Game generation started. Check status in half a minute.",
    };
  }

  private async generateGame(requestId: string, description: string, userId: string) {
    try {
      const randomCards = await this.cardsService.getRandomCardForGeneration(10);
      const cardsData = randomCards.map(card => card.question_en);
      const generationData = await this.generateNewGameData(description, JSON.stringify(cardsData));

      if (
        !generationData ||
        !generationData.cards ||
        generationData.cards.length === 0 ||
        !generationData.name_en ||
        !generationData.description_en
      ) {
        this.logger.error(`Failed to generate new game for ${requestId}: ${JSON.stringify(generationData)}`);
        await this.gameGenerationStore.updateTaskStatus(requestId, "failed", {
          generationData: JSON.stringify(generationData),
          error: "Failed to generate new game",
        });
        return;
      }

      const category = await this.categoriesService.create({
        name: generationData.name_en,
        description: generationData.description_en,
        language: AppLanguage.ENGLISH,
        isPublic: false,
      });
      for (const cardData of generationData.cards) {
        await this.cardsService.create({
          question: cardData.question_en,
          language: AppLanguage.ENGLISH,
          categoryId: category.id,
        });
        //set a 5-second delay between cards to let translations finish
        await new Promise(resolve => setTimeout(resolve, 5000));
      }

      await this.gameGenerationStore.updateTaskStatus(requestId, "completed", {
        categoryId: category.id,
        generationData: JSON.stringify(generationData),
        gameName: generationData.name_en,
        cardsCount: generationData.cards.length,
      });

      await this.categoriesService.setUserId(category.id, userId);

      this.eventEmitter.emit("game.generation.completed", new GameGenerationCompletedEvent(userId, category.id));

      this.logger.log(`Game generation completed for request ${requestId}`);
    } catch (e) {
      const error = e as Error;
      this.logger.error(`Error in background game generation for request ${requestId}: ${error.message}`, error.stack);
      await this.gameGenerationStore.updateTaskStatus(requestId, "failed", {
        error: error.message,
      });
    }
  }
}
