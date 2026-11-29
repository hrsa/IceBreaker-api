import { ConfigService } from "@nestjs/config";
import Redis from "ioredis";
import { RedisPubSubService } from "../src/redis-pub-sub/redis-pub-sub.service";

jest.mock("ioredis", () => {
  const instance = { publish: jest.fn(), subscribe: jest.fn(), on: jest.fn(), disconnect: jest.fn() };
  return { __esModule: true, default: jest.fn(() => instance) };
});

describe("RedisPubSubService", () => {
  let service: RedisPubSubService;
  let redisInstance: { publish: jest.Mock; subscribe: jest.Mock; on: jest.Mock; disconnect: jest.Mock };
  let configService: { get: jest.Mock; getOrThrow: jest.Mock };

  beforeEach(() => {
    redisInstance = (Redis as unknown as jest.Mock)();
    redisInstance.publish.mockReset().mockResolvedValue(1);
    configService = {
      get: jest.fn((_key: string, defaultValue?: unknown) => defaultValue),
      getOrThrow: jest.fn((key: string) => {
        if (key === "ADMIN_TELEGRAM_ID") return "42";
        return "test-value";
      }),
    };
    service = new RedisPubSubService(configService as unknown as ConfigService);
  });

  it("publish serializes the event with type, data, and timestamp", async () => {
    await service.publish("app-events", "telegram.message", { hello: "world" });

    expect(redisInstance.publish).toHaveBeenCalledWith("app-events", expect.stringMatching(/"type":"telegram.message"/));
    const payload = JSON.parse(redisInstance.publish.mock.calls[0][1]);
    expect(payload.data).toEqual({ hello: "world" });
    expect(typeof payload.timestamp).toBe("number");
  });

  it("adminTelegramNotification publishes a telegram.message event for the admin", async () => {
    await service.adminTelegramNotification("Backup failed");

    const payload = JSON.parse(redisInstance.publish.mock.calls[0][1]);
    expect(redisInstance.publish.mock.calls[0][0]).toBe("app-events");
    expect(payload.type).toBe("telegram.message");
    expect(payload.data.telegramId).toBe("42");
    expect(payload.data.messageText).toBe("Backup failed");
  });

  it("publish rethrows when Redis fails", async () => {
    redisInstance.publish.mockRejectedValueOnce(new Error("redis down"));

    await expect(service.publish("app-events", "telegram.message", {})).rejects.toThrow("redis down");
  });
});
