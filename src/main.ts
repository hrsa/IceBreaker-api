import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { getBotToken } from "nestjs-telegraf";
import { Context, Telegraf } from "telegraf";
import { join } from "path";
import { NestExpressApplication } from "@nestjs/platform-express";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const configService = app.get(ConfigService);
  app.enableShutdownHooks();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    })
  );
  app.useStaticAssets(join(__dirname, "..", "assets"), {
    prefix: "/assets/",
  });

  const corsOrigin = configService.get<string>("CORS_ORIGIN", "*");
  app.enableCors({ origin: corsOrigin === "*" ? true : corsOrigin.split(",").map(origin => origin.trim()) });
  const bot = app.get<Telegraf<Context>>(getBotToken());
  app.use(bot.webhookCallback(configService.get<string>("TELEGRAM_BOT_HOOK_PATH", "/tg-webhook")));

  const config = new DocumentBuilder()
    .setTitle("IceMelter API")
    .setDescription("IceMelter helps you spark meaningful conversations with anyone!")
    .setVersion("1.0")
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup("api", app, document);

  await app.listen(configService.get<string>("APP_PORT", "3000"));
}

void bootstrap();
