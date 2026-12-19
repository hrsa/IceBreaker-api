import { ConfigService } from "@nestjs/config";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { BackupsService } from "../src/backups/backups.service";
import { GoogleDriveProvider } from "../src/backups/providers/google-drive.provider";
import { S3Provider } from "../src/backups/providers/s3.provider";

describe("BackupsService", () => {
  let service: BackupsService;
  let dir: string;
  let googleDrive: { upload: jest.Mock; cleanup: jest.Mock };
  let s3: { upload: jest.Mock; cleanup: jest.Mock };
  let configService: { get: jest.Mock; getOrThrow: jest.Mock };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "backups-test-"));
    configService = {
      get: jest.fn((key: string, defaultValue?: unknown) => {
        if (key === "BACKUP_DIR") return dir;
        if (key === "BACKUP_UPLOAD_PROVIDER") return "s3";
        return defaultValue;
      }),
      getOrThrow: jest.fn((key: string) => {
        if (key === "BACKUP_RETENTION_DAYS") return 30;
        throw new Error(`Unexpected config key: ${key}`);
      }),
    };
    googleDrive = { upload: jest.fn(), cleanup: jest.fn() };
    s3 = {
      upload: jest.fn().mockResolvedValue({ success: true, provider: "s3" }),
      cleanup: jest.fn().mockResolvedValue({ deletedCount: 1, deletedFiles: ["old.sql.gz"], errors: [], provider: "s3" }),
    };
    service = new BackupsService(
      configService as unknown as ConfigService,
      googleDrive as unknown as GoogleDriveProvider,
      s3 as unknown as S3Provider
    );
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("creates the backup dir at startup when missing", () => {
    const missing = join(dir, "nested", "backups");
    configService.get.mockImplementation((key: string, defaultValue?: unknown) => (key === "BACKUP_DIR" ? missing : defaultValue));
    new BackupsService(
      configService as unknown as ConfigService,
      googleDrive as unknown as GoogleDriveProvider,
      s3 as unknown as S3Provider
    );
    expect(existsSync(missing)).toBe(true);
  });

  it("bulkUpload uploads only backup files to the chosen provider and deletes them", async () => {
    writeFileSync(join(dir, "a.sql"), "x");
    writeFileSync(join(dir, "b.sql.gz"), "x");
    writeFileSync(join(dir, "ignore.txt"), "x");

    const results = await service.bulkUpload("s3");

    expect(s3.upload).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(2);
    expect(results.every(result => result.success)).toBe(true);
    expect(existsSync(join(dir, "a.sql"))).toBe(false);
    expect(existsSync(join(dir, "b.sql.gz"))).toBe(false);
    expect(existsSync(join(dir, "ignore.txt"))).toBe(true);
  });

  it("bulkUpload defaults to the configured provider only when no provider is given", async () => {
    writeFileSync(join(dir, "a.sql"), "x");

    const results = await service.bulkUpload();

    expect(s3.upload).toHaveBeenCalledTimes(1);
    expect(googleDrive.upload).not.toHaveBeenCalled();
    expect(results).toHaveLength(1);
    expect(results[0].success).toBe(true);
  });

  it("bulkUpload returns an empty array when no backup files exist", async () => {
    expect(await service.bulkUpload("s3")).toEqual([]);
    expect(s3.upload).not.toHaveBeenCalled();
  });

  it("bulkUpload records per-file failures without throwing", async () => {
    writeFileSync(join(dir, "a.sql"), "x");
    s3.upload.mockResolvedValue({ success: false, message: "disk full", provider: "s3" });

    const results = await service.bulkUpload("s3");

    expect(results).toHaveLength(1);
    expect(results[0].success).toBe(false);
    expect(results[0].message).toBe("disk full");
    expect(existsSync(join(dir, "a.sql"))).toBe(true);
  });

  it("bulkUpload keeps the local file when the upload throws", async () => {
    writeFileSync(join(dir, "a.sql"), "x");
    s3.upload.mockRejectedValue(new Error("network down"));

    const results = await service.bulkUpload("s3");

    expect(results).toHaveLength(1);
    expect(results[0].success).toBe(false);
    expect(existsSync(join(dir, "a.sql"))).toBe(true);
  });

  it("bulkUpload does not report a failure when a concurrent run already deleted the file", async () => {
    const file = join(dir, "a.sql.gz");
    writeFileSync(file, "x");
    s3.upload.mockImplementation(() => {
      rmSync(file, { force: true });
      return Promise.resolve({ success: true, provider: "s3" });
    });

    const results = await service.bulkUpload("s3");

    expect(results).toHaveLength(1);
    expect(results[0].success).toBe(true);
  });

  it("bulkUpload does not report an upload failure when the local delete fails", async () => {
    mkdirSync(join(dir, "c.sql"));

    const results = await service.bulkUpload("s3");

    expect(results).toHaveLength(1);
    expect(results[0].success).toBe(true);
  });

  it("cleanupCloudBackups aggregates provider results and errors", async () => {
    googleDrive.cleanup.mockRejectedValue(new Error("gdrive down"));

    const results = await service.cleanupCloudBackups(undefined, undefined);

    expect(results).toHaveLength(2);
    const s3Result = results.find(result => result.provider === "s3");
    expect(s3Result?.deletedCount).toBe(1);
    const driveResult = results.find(result => result.provider === "google-drive");
    expect(driveResult?.errors[0]).toContain("gdrive down");
  });
});
