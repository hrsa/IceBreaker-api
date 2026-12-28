import { Module } from "@nestjs/common";
import { TelegrafModule, TelegrafModuleOptions } from "nestjs-telegraf";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TelegramService } from "./telegram.service";
import { TelegramUpdate } from "./telegram.update";
import { UsersModule } from "../users/users.module";
import { CategoriesModule } from "../categories/categories.module";
import { CardsModule } from "../cards/cards.module";
import { ProfilesModule } from "../profiles/profiles.module";
import { LanguageUtilsModule } from "../common/utils/language-utils.module";
import { StateFactory } from "./states/state.factory";
import { AuthenticationState } from "./states/authentication.state";
import { ProfileSelectionState } from "./states/profile-selection.state";
import { CategorySelectionState } from "./states/category-selection.state";
import { CardRetrievalState } from "./states/card-retrieval.state";
import { ProfileCreationState } from "./states/profile-creation.state";
import { RedisSessionService } from "../redis-session/redis-session.middleware";
import { RedisSessionModule } from "../redis-session/redis-session.module";
import { SuggestionsModule } from "../suggestions/suggestions.module";
import { SuggestionCreationState } from "./states/suggestion-creation.state";
import { SignupEmailState } from "./states/signup-email.state";
import { SignupNameState } from "./states/signup-name.state";
import { CardPreferencesModule } from "../card-preferences/card-preferences.module";
import { ProfileDeletionState } from "./states/profile-deletion.state";
import { HelpState } from "./states/help.state";
import { BullModule } from "@nestjs/bullmq";
import { TelegramMessageProcessor } from "./telegram-message.processor";
import { GameGenerationState } from "./states/game-generation.state";
import { AIModule } from "../ai/ai.module";
import { session } from "telegraf";
import * as https from "node:https";
import { RedisPubSubModule } from "../redis-pub-sub/redis-pub-sub.module";
import { BroadcastState } from "./states/broadcast.state";

@Module({
  imports: [
    RedisPubSubModule,
    TelegrafModule.forRootAsync({
      imports: [ConfigModule, RedisSessionModule],
      inject: [ConfigService, RedisSessionService],
      useFactory: (configService: ConfigService, redisSessionService: RedisSessionService) => {
        const appEnv = configService.get<string>("APP_ENV");

        if (appEnv === "testing") {
          return {
            token: configService.get<string>("TELEGRAM_BOT_TOKEN"),
            middlewares: [session()],
            include: [],
            options: { telegram: { testEnv: true } },
          } as TelegrafModuleOptions;
        }

        const options: Record<string, any> = {
          token: configService.get<string>("TELEGRAM_BOT_TOKEN"),
          middlewares: [redisSessionService.middleware()],
          include: [TelegramModule],
          options: {
            telegram: {
              // Telegram drops idle keep-alive connections, and reusing a stale
              // socket fails uploads with "socket hang up". Use a fresh connection per call.
              agent: new https.Agent({ keepAlive: false }),
            },
          },
        };

        if (appEnv === "production") {
          options.token = configService.getOrThrow<string>("TELEGRAM_BOT_TOKEN");
          options.launchOptions = {
            webhook: {
              domain: configService.getOrThrow<string>("TELEGRAM_BOT_DOMAIN"),
              hookPath: configService.get<string>("TELEGRAM_BOT_HOOK_PATH", "/tg-webhook"),
            },
          };
        }

        return options as TelegrafModuleOptions;
      },
    }),

    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        connection: {
          host: configService.getOrThrow<string>("REDIS_HOST"),
          port: configService.getOrThrow<number>("REDIS_PORT"),
          password: configService.getOrThrow<string>("REDIS_PASSWORD"),
          db: configService.getOrThrow<number>("REDIS_DB", 0),
        },
      }),
    }),
    BullModule.registerQueue({
      name: "telegram-messages",
    }),
    UsersModule,
    ProfilesModule,
    CategoriesModule,
    CardsModule,
    LanguageUtilsModule,
    SuggestionsModule,
    AIModule,
    CardPreferencesModule,
  ],
  providers: [
    TelegramService,
    TelegramUpdate,
    StateFactory,
    HelpState,
    AuthenticationState,
    ProfileSelectionState,
    ProfileCreationState,
    ProfileDeletionState,
    CategorySelectionState,
    CardRetrievalState,
    SuggestionCreationState,
    SignupEmailState,
    SignupNameState,
    GameGenerationState,
    BroadcastState,
    RedisSessionService,
    TelegramMessageProcessor,
  ],
  exports: [TelegramService],
})
export class TelegramModule {}
