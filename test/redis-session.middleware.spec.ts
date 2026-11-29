import { ConfigService } from "@nestjs/config";
import { Redis } from "ioredis";
import { AppLanguage } from "../src/common/constants/app-language.enum";
import { RedisSessionService } from "../src/redis-session/redis-session.middleware";
import { UsersService } from "../src/users/users.service";

jest.mock("ioredis", () => {
  const instance = { get: jest.fn(), set: jest.fn(), del: jest.fn(), on: jest.fn(), disconnect: jest.fn() };
  const ctor = jest.fn(() => instance);
  return { __esModule: true, default: ctor, Redis: ctor };
});

describe("RedisSessionService", () => {
  let service: RedisSessionService;
  let redisInstance: { get: jest.Mock; set: jest.Mock; del: jest.Mock };
  let usersService: { findByTelegramId: jest.Mock };
  let configService: { get: jest.Mock };

  beforeEach(() => {
    redisInstance = (Redis as unknown as jest.Mock)();
    redisInstance.get.mockReset().mockResolvedValue(null);
    redisInstance.set.mockReset().mockResolvedValue("OK");
    redisInstance.del.mockReset().mockResolvedValue(1);
    configService = {
      get: jest.fn((key: string, defaultValue?: unknown) => (key === "SESSION_TTL" ? 100 : defaultValue)),
    };
    usersService = { findByTelegramId: jest.fn().mockRejectedValue(new Error("no user")) };
    service = new RedisSessionService(configService as unknown as ConfigService, usersService as unknown as UsersService);
  });

  it("getSession returns a default session when chatId is missing", async () => {
    expect(await service.getSession(undefined)).toEqual({ language: AppLanguage.ENGLISH });
  });

  it("getSession parses the stored JSON", async () => {
    redisInstance.get.mockResolvedValue(JSON.stringify({ language: AppLanguage.RUSSIAN, userId: "u1" }));

    const session = await service.getSession("7");

    expect(redisInstance.get).toHaveBeenCalledWith("session:7");
    expect(session.language).toBe(AppLanguage.RUSSIAN);
    expect(session.userId).toBe("u1");
  });

  it("saveSession writes with the configured TTL", async () => {
    await service.saveSession(7, { language: AppLanguage.ENGLISH });

    expect(redisInstance.set).toHaveBeenCalledWith("session:7", JSON.stringify({ language: AppLanguage.ENGLISH }), "EX", 100);
  });

  it("clearSession deletes the key", async () => {
    await service.clearSession("7");

    expect(redisInstance.del).toHaveBeenCalledWith("session:7");
  });

  it("middleware attaches a session to the context and saves it after next", async () => {
    const ctx: Record<string, unknown> = { message: { from: { id: 7 } }, chat: { id: 7 } };
    const next = jest.fn().mockResolvedValue(undefined);

    await service.middleware()(ctx as never, next);

    expect(next).toHaveBeenCalled();
    expect((ctx.session as { language: AppLanguage }).language).toBe(AppLanguage.ENGLISH);
    expect(redisInstance.set).toHaveBeenCalledWith("session:7", expect.any(String), "EX", 100);
  });
});
