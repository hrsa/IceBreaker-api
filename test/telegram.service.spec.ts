import * as fs from "node:fs";
import { Context } from "telegraf";
import { TelegramService } from "../src/telegram/telegram.service";
import { GreetingSynthesisError, KontorkaSynthesisError } from "../src/ai/ai.service";
import { AppLanguage } from "../src/common/constants/app-language.enum";

const mockFsStore = new Map<string, Buffer>();

jest.mock("node:fs", () => {
  const actual = jest.requireActual("node:fs");
  return {
    ...actual,
    createReadStream: jest.fn(actual.createReadStream),
    readFileSync: jest.fn(actual.readFileSync),
    existsSync: jest.fn(actual.existsSync),
    unlinkSync: jest.fn(actual.unlinkSync),
  };
});

const fsMock = fs as unknown as {
  createReadStream: jest.Mock;
  readFileSync: jest.Mock;
  existsSync: jest.Mock;
  unlinkSync: jest.Mock;
};

const fetchMock = jest.fn();

describe("TelegramService", () => {
  let service: TelegramService;
  let bot: { telegram: { deleteMessage: jest.Mock; editMessageText: jest.Mock } };
  let configService: { get: jest.Mock; getOrThrow: jest.Mock };
  let usersService: { findByTelegramId: jest.Mock };
  let aiService: { sayHello: jest.Mock; kontorka: jest.Mock };
  let translate: { t: jest.Mock };
  let session: { language: AppLanguage; botMessageIds?: number[] };
  let ctx: Context;

  const helloFilePath = "/app/storage/Hello-Anton-123456.ogg";
  const kontorkaFilePath = "/app/storage/Kontorka-123456.ogg";

  beforeEach(() => {
    mockFsStore.clear();
    jest.clearAllMocks();

    fsMock.createReadStream.mockImplementation((filePath: string) => ({ path: filePath }));
    fsMock.readFileSync.mockImplementation((filePath: string) => mockFsStore.get(filePath) ?? Buffer.from("ogg"));
    fsMock.existsSync.mockImplementation((filePath: string) => mockFsStore.has(filePath));
    fsMock.unlinkSync.mockImplementation((filePath: string) => {
      mockFsStore.delete(filePath);
    });

    fetchMock.mockResolvedValue({
      json: () => Promise.resolve({ ok: true, result: { message_id: 42 } }),
    });
    (globalThis as any).fetch = fetchMock;

    bot = {
      telegram: {
        deleteMessage: jest.fn().mockResolvedValue(true),
        editMessageText: jest.fn().mockResolvedValue(true),
      },
    };
    configService = {
      get: jest.fn(),
      getOrThrow: jest.fn((key: string) => (key === "TELEGRAM_BOT_TOKEN" ? "test-token" : undefined)),
    };
    usersService = { findByTelegramId: jest.fn().mockResolvedValue({ id: "user-1", name: "Anton" }) };
    aiService = { sayHello: jest.fn(), kontorka: jest.fn() };
    translate = { t: jest.fn((key: string) => key) };

    service = new TelegramService(
      bot as any,
      { add: jest.fn() } as any,
      configService as any,
      {} as any,
      { subscribe: jest.fn() } as any,
      usersService as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      aiService as any,
      translate as any
    );

    session = { language: AppLanguage.ENGLISH };
    ctx = {
      chat: { id: 123 },
      message: { chat: { id: 123 }, message_id: 7 },
      session,
      reply: jest.fn().mockResolvedValue({ message_id: 99 }),
    } as unknown as Context;
  });

  afterEach(() => {
    delete (globalThis as any).fetch;
  });

  describe("sayHello", () => {
    it("shows a thinking placeholder, then replaces it with the voice message and removes the file", async () => {
      aiService.sayHello.mockResolvedValue(helloFilePath);
      mockFsStore.set(helloFilePath, Buffer.from("ogg"));

      await service.sayHello(ctx);

      expect(aiService.sayHello).toHaveBeenCalledWith("Anton", AppLanguage.ENGLISH);
      expect(ctx.reply).toHaveBeenCalledTimes(1);
      expect(ctx.reply).toHaveBeenCalledWith("telegram.thinking");
      expect(bot.telegram.deleteMessage).toHaveBeenCalledWith(123, 7);
      expect(bot.telegram.deleteMessage).toHaveBeenCalledWith(123, 99);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe("https://api.telegram.org/bottest-token/sendVoice");
      expect(session.botMessageIds).toEqual([42]);
      expect(fsMock.unlinkSync).toHaveBeenCalledWith(helloFilePath);
      expect(bot.telegram.editMessageText).not.toHaveBeenCalled();
    });

    it("edits the placeholder into the greeting text when audio synthesis fails", async () => {
      aiService.sayHello.mockRejectedValue(new GreetingSynthesisError("realtime exploded", "Hello, Anton!"));

      await service.sayHello(ctx);

      expect(ctx.reply).toHaveBeenCalledWith("telegram.thinking");
      expect(bot.telegram.editMessageText).toHaveBeenCalledWith(123, 99, undefined, "Hello, Anton!");
      expect(session.botMessageIds).toEqual([99]);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(fsMock.unlinkSync).not.toHaveBeenCalled();
    });

    it("edits the placeholder into a localized error when the failure carries no greeting text", async () => {
      aiService.sayHello.mockRejectedValue(new Error("openai is down"));

      await service.sayHello(ctx);

      expect(translate.t).toHaveBeenCalledWith("telegram.errors.greeting_failed", { lang: AppLanguage.ENGLISH });
      expect(bot.telegram.editMessageText).toHaveBeenCalledWith(123, 99, undefined, "telegram.errors.greeting_failed");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("cleans up the audio file when sending the voice message fails", async () => {
      aiService.sayHello.mockResolvedValue(helloFilePath);
      mockFsStore.set(helloFilePath, Buffer.from("ogg"));
      fetchMock.mockRejectedValue(new Error("telegram api error"));

      await service.sayHello(ctx);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fsMock.unlinkSync).toHaveBeenCalledWith(helloFilePath);
      expect(bot.telegram.editMessageText).toHaveBeenCalledWith(123, 99, undefined, "telegram.errors.greeting_failed");
    });

    it("retries once when the voice upload fails with a transient network error", async () => {
      aiService.sayHello.mockResolvedValue(helloFilePath);
      mockFsStore.set(helloFilePath, Buffer.from("ogg"));
      fetchMock
        .mockRejectedValueOnce(new Error("fetch failed"))
        .mockResolvedValueOnce({ json: () => Promise.resolve({ ok: true, result: { message_id: 42 } }) });

      await service.sayHello(ctx);

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(session.botMessageIds).toEqual([42]);
      expect(ctx.reply).toHaveBeenCalledTimes(1);
      expect(fsMock.unlinkSync).toHaveBeenCalledWith(helloFilePath);
    });
  });

  describe("kontorka", () => {
    it("sends the rewritten text as a voice message and removes the file", async () => {
      aiService.kontorka.mockResolvedValue(kontorkaFilePath);
      mockFsStore.set(kontorkaFilePath, Buffer.from("ogg"));

      await service.kontorka(ctx, "some text", "excited");

      expect(aiService.kontorka).toHaveBeenCalledWith("some text", "excited");
      expect(ctx.reply).toHaveBeenCalledWith("telegram.thinking");
      expect(bot.telegram.deleteMessage).toHaveBeenCalledWith(123, 99);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(session.botMessageIds).toEqual([42]);
      expect(fsMock.unlinkSync).toHaveBeenCalledWith(kontorkaFilePath);
    });

    it("edits the placeholder into the rewritten text when synthesis fails", async () => {
      aiService.kontorka.mockRejectedValue(new KontorkaSynthesisError("boom", "Переписанный текст"));

      await service.kontorka(ctx, "some text");

      expect(aiService.kontorka).toHaveBeenCalledWith("some text", "");
      expect(bot.telegram.editMessageText).toHaveBeenCalledWith(123, 99, undefined, "Переписанный текст");
      expect(session.botMessageIds).toEqual([99]);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
