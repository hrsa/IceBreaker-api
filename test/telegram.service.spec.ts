import * as fs from "node:fs";
import { Context } from "telegraf";
import { TelegramService } from "../src/telegram/telegram.service";
import { GreetingSynthesisError } from "../src/ai/ai.service";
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
  let bot: { telegram: { deleteMessage: jest.Mock } };
  let configService: { get: jest.Mock; getOrThrow: jest.Mock };
  let usersService: { findByTelegramId: jest.Mock };
  let aiService: { sayHello: jest.Mock };
  let translate: { t: jest.Mock };
  let session: { language: AppLanguage; botMessageIds?: number[] };
  let ctx: Context;

  const helloFilePath = "/app/storage/Hello-Anton-123456.ogg";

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
      json: async () => ({ ok: true, result: { message_id: 42 } }),
    });
    (globalThis as any).fetch = fetchMock;

    bot = {
      telegram: {
        deleteMessage: jest.fn().mockResolvedValue(true),
      },
    };
    configService = {
      get: jest.fn(),
      getOrThrow: jest.fn((key: string) => (key === "TELEGRAM_BOT_TOKEN" ? "test-token" : undefined)),
    };
    usersService = { findByTelegramId: jest.fn().mockResolvedValue({ id: "user-1", name: "Anton" }) };
    aiService = { sayHello: jest.fn() };
    translate = { t: jest.fn().mockReturnValue("translated greeting failed message") };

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
    it("sends the synthesized greeting as a voice message and removes the file", async () => {
      aiService.sayHello.mockResolvedValue(helloFilePath);
      mockFsStore.set(helloFilePath, Buffer.from("ogg"));

      await service.sayHello(ctx);

      expect(aiService.sayHello).toHaveBeenCalledWith("Anton", AppLanguage.ENGLISH);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe("https://api.telegram.org/bottest-token/sendVoice");
      expect(session.botMessageIds).toEqual([42]);
      expect(fsMock.unlinkSync).toHaveBeenCalledWith(helloFilePath);
      expect(ctx.reply).not.toHaveBeenCalled();
    });

    it("replies with the greeting text when audio synthesis fails", async () => {
      aiService.sayHello.mockRejectedValue(new GreetingSynthesisError("realtime exploded", "Hello, Anton!"));

      await service.sayHello(ctx);

      expect(ctx.reply).toHaveBeenCalledWith("Hello, Anton!");
      expect(fetchMock).not.toHaveBeenCalled();
      expect(fsMock.unlinkSync).not.toHaveBeenCalled();
    });

    it("replies with a localized error when the failure carries no greeting text", async () => {
      aiService.sayHello.mockRejectedValue(new Error("openai is down"));

      await service.sayHello(ctx);

      expect(translate.t).toHaveBeenCalledWith("telegram.errors.greeting_failed", { lang: AppLanguage.ENGLISH });
      expect(ctx.reply).toHaveBeenCalledWith("translated greeting failed message");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("cleans up the audio file when sending the voice message fails", async () => {
      aiService.sayHello.mockResolvedValue(helloFilePath);
      mockFsStore.set(helloFilePath, Buffer.from("ogg"));
      fetchMock.mockRejectedValue(new Error("telegram api error"));

      await service.sayHello(ctx);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fsMock.unlinkSync).toHaveBeenCalledWith(helloFilePath);
      expect(ctx.reply).toHaveBeenCalledWith("translated greeting failed message");
    });

    it("retries once when the voice upload fails with a transient network error", async () => {
      aiService.sayHello.mockResolvedValue(helloFilePath);
      mockFsStore.set(helloFilePath, Buffer.from("ogg"));
      fetchMock
        .mockRejectedValueOnce(new Error("fetch failed"))
        .mockResolvedValueOnce({ json: async () => ({ ok: true, result: { message_id: 42 } }) });

      await service.sayHello(ctx);

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(session.botMessageIds).toEqual([42]);
      expect(ctx.reply).not.toHaveBeenCalled();
      expect(fsMock.unlinkSync).toHaveBeenCalledWith(helloFilePath);
    });
  });
});
