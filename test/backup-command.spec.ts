import { ConfigService } from "@nestjs/config";
import { BackupCommand } from "../src/commands/backup.command";
import { BackupsService } from "../src/backups/backups.service";
import { RedisPubSubService } from "../src/redis-pub-sub/redis-pub-sub.service";
import { CleanupResult, UploadResult } from "../src/backups/interfaces/upload-provider.interface";

describe("BackupCommand notifications", () => {
  let backupsService: { bulkUpload: jest.Mock; cleanupCloudBackups: jest.Mock };
  let redisPubSub: { adminTelegramNotification: jest.Mock };
  let exitSpy: jest.SpyInstance;

  const createCommand = (notifyMode?: string): BackupCommand => {
    const configService = {
      get: jest.fn((key: string, defaultValue?: unknown) => (key === "BACKUP_NOTIFY_MODE" ? (notifyMode ?? defaultValue) : defaultValue)),
    };
    return new BackupCommand(
      backupsService as unknown as BackupsService,
      redisPubSub as unknown as RedisPubSubService,
      configService as unknown as ConfigService
    );
  };

  const successUpload: UploadResult = { success: true, provider: "google-drive" };
  const failedUpload: UploadResult = { success: false, message: "disk full", provider: "s3" };
  const cleanResult: CleanupResult = { deletedCount: 2, deletedFiles: ["a.sql.gz"], errors: [], provider: "google-drive" };
  const dirtyResult: CleanupResult = { deletedCount: 0, deletedFiles: [], errors: ["permission denied"], provider: "s3" };

  beforeEach(() => {
    backupsService = { bulkUpload: jest.fn(), cleanupCloudBackups: jest.fn() };
    redisPubSub = { adminTelegramNotification: jest.fn().mockResolvedValue(undefined) };
    exitSpy = jest.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("sends a success notification on upload in default (all) mode", async () => {
    backupsService.bulkUpload.mockResolvedValue([successUpload]);
    await createCommand(undefined).run(["upload"]);

    expect(redisPubSub.adminTelegramNotification).toHaveBeenCalledWith(expect.stringContaining("Backup upload complete"));
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it("stays silent on success in error-only mode", async () => {
    backupsService.bulkUpload.mockResolvedValue([successUpload]);
    await createCommand("error-only").run(["upload"]);

    expect(redisPubSub.adminTelegramNotification).not.toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it("notifies on partial upload failures in error-only mode", async () => {
    backupsService.bulkUpload.mockResolvedValue([successUpload, failedUpload]);
    await createCommand("error-only").run(["upload"]);

    expect(redisPubSub.adminTelegramNotification).toHaveBeenCalledWith(expect.stringContaining("Backup upload failed"));
    expect(redisPubSub.adminTelegramNotification).toHaveBeenCalledWith(expect.stringContaining("disk full"));
  });

  it("stays silent on failures in none mode", async () => {
    backupsService.bulkUpload.mockResolvedValue([failedUpload]);
    await createCommand("none").run(["upload"]);

    expect(redisPubSub.adminTelegramNotification).not.toHaveBeenCalled();
  });

  it("notifies on a thrown error even in error-only mode and exits 1", async () => {
    backupsService.bulkUpload.mockRejectedValue(new Error("redis down"));
    await createCommand("error-only").run(["upload"]);

    expect(redisPubSub.adminTelegramNotification).toHaveBeenCalledWith(expect.stringContaining("redis down"));
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it("sends a failure notification for cleanup errors in error-only mode", async () => {
    backupsService.cleanupCloudBackups.mockResolvedValue([dirtyResult]);
    await createCommand("error-only").run(["cleanup", undefined as unknown as string, "30"]);

    expect(redisPubSub.adminTelegramNotification).toHaveBeenCalledWith(expect.stringContaining("permission denied"));
  });

  it("stays silent on successful cleanup in error-only mode", async () => {
    backupsService.cleanupCloudBackups.mockResolvedValue([cleanResult]);
    await createCommand("error-only").run(["cleanup"]);

    expect(redisPubSub.adminTelegramNotification).not.toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(0);
  });
});
