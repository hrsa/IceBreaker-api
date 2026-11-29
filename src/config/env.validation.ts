import { z } from "zod";

/**
 * Required keys fail fast at boot; everything else keeps its current
 * optional-with-default behavior. Extra keys pass through (.loose()).
 */
const envSchema = z
  .object({
    APP_ENV: z.string().default("development"),
    APP_PORT: z.coerce.number().default(3000),
    APP_URL: z.string().url(),
    DB_HOST: z.string().min(1),
    DB_PORT: z.coerce.number().int().positive(),
    DB_USER: z.string().min(1),
    DB_PASSWORD: z.string(),
    DB_NAME: z.string().min(1),
    REDIS_HOST: z.string().min(1),
    REDIS_PORT: z.coerce.number().int().positive(),
    REDIS_PASSWORD: z.string().default(""),
    REDIS_DB: z.coerce.number().int().min(0).default(0),
    JWT_SECRET: z.string().min(1),
    TELEGRAM_BOT_TOKEN: z.string().min(1),
    TELEGRAM_BOT_DOMAIN: z.string().min(1),
    TELEGRAM_BOT_HOOK_PATH: z.string().default("/tg-webhook"),
    KOFI_VERIFICATION_TOKEN: z.string().min(1),
    BUY_COFFEE_LINK: z.string().url(),
    ADMIN_TELEGRAM_ID: z.string().min(1),
    MISTRAL_API_KEY: z.string().min(1),
    GREETING_PROMPT: z.string().min(1),
    GAME_GENERATION_PROMPT: z.string().min(1),
    TRANSLATION_PROMPT: z.string().min(1),
  })
  .loose();

export function validateEnv(config: Record<string, unknown>): Record<string, unknown> {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    const details = result.error.issues.map(issue => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
}
