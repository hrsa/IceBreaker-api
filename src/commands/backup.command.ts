import { getErrorMessage } from "../common/utils/error.utils";
import { CommandRunner } from "nest-commander";
import { Command } from "nest-commander";
import { ConfigService } from "@nestjs/config";
import { BackupsService } from "../backups/backups.service";
import { UploadProviderType } from "../backups/interfaces/upload-provider.interface";
import { RedisPubSubService } from "../redis-pub-sub/redis-pub-sub.service";

type BackupNotifyMode = "all" | "error-only" | "none";

@Command({
  name: "backup",
  description: "Database backup operations",
  arguments: "<action> [provider] [days]",
  argsDescription: {
    action: "Action: upload, cleanup",
    provider: "Upload provider: google-drive, s3 (optional - uploads to all if not specified)",
    days: "Retention days for cleanup (optional, default: 7)",
  },
})
export class BackupCommand extends CommandRunner {
  constructor(
    private readonly backupsService: BackupsService,
    private readonly redisPubSub: RedisPubSubService,
    private readonly configService: ConfigService
  ) {
    super();
  }

  private get notifyMode(): BackupNotifyMode {
    const mode = this.configService.get<string>("BACKUP_NOTIFY_MODE", "all");
    return mode === "error-only" || mode === "none" ? mode : "all";
  }

  private async notifySuccess(message: string): Promise<void> {
    if (this.notifyMode === "all") {
      await this.redisPubSub.adminTelegramNotification(message);
    }
  }

  private async notifyFailure(message: string): Promise<void> {
    if (this.notifyMode !== "none") {
      // Telegram caps messages at 4096 chars; keep the error list readable.
      const truncated = message.length > 3500 ? message.slice(0, 3500) + "…" : message;
      await this.redisPubSub.adminTelegramNotification(truncated);
    }
  }

  async run(inputs: string[], _options?: Record<string, string>): Promise<void> {
    const [action, provider, days] = inputs;

    try {
      switch (action) {
        case "upload": {
          const results = await this.backupsService.bulkUpload(provider as UploadProviderType);
          const failures = results.filter(result => !result.success).map(result => result.message ?? "Unknown error");
          if (failures.length > 0) {
            console.error(`❌ ${failures.length} of ${results.length} uploads failed`);
            await this.notifyFailure(`❌ Backup upload failed (${failures.length}/${results.length} uploads):\n${failures.join("\n")}`);
          } else {
            console.log("✅ Upload complete");
            await this.notifySuccess("Backup upload complete! 📔🗃️🗄️");
          }
          break;
        }
        case "cleanup": {
          const results = await this.backupsService.cleanupCloudBackups(parseInt(days), provider as UploadProviderType);
          const failures = results.flatMap(result => result.errors);
          if (failures.length > 0) {
            console.error(`❌ Cleanup reported ${failures.length} error(s)`);
            await this.notifyFailure(`❌ Backup cleanup failed:\n${failures.join("\n")}`);
          } else {
            console.log("✅ Cleanup complete");
            await this.notifySuccess("Backup cleanup complete! 🧹🧼🧽");
          }
          break;
        }
        default:
          console.error("Error: Unknown action");
          console.log("Available actions:");
          console.log("  upload [provider] [directory]   - Upload all backup files");
          console.log("  cleanup [provider] [days]       - Cleanup old backups (default: 60 days)");
          process.exit(1);
      }
    } catch (error) {
      console.error(`❌ Error: ${getErrorMessage(error)}`);
      try {
        await this.notifyFailure(`❌ Backup ${action} failed: ${getErrorMessage(error)}`);
      } catch (notificationError) {
        console.error(`Failed to send backup failure notification: ${getErrorMessage(notificationError)}`);
      }
      process.exit(1);
    }
    process.exit(0);
  }
}
