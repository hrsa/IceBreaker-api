import { Context } from "telegraf";
import { TelegramUpdate } from "../src/telegram/telegram.update";
import { AppLanguage } from "../src/common/constants/app-language.enum";

describe("TelegramUpdate /kontorka", () => {
  let update: TelegramUpdate;
  let telegramService: {
    deleteUserMessage: jest.Mock;
    userIsAdmin: jest.Mock;
    kontorka: jest.Mock;
  };
  let translate: { t: jest.Mock };

  const makeCtx = (text: string): Context =>
    ({
      chat: { id: 123 },
      message: { chat: { id: 123 }, message_id: 7, text },
      session: { language: AppLanguage.ENGLISH },
      reply: jest.fn().mockResolvedValue({ message_id: 99 }),
    }) as unknown as Context;

  beforeEach(() => {
    jest.clearAllMocks();
    telegramService = {
      deleteUserMessage: jest.fn().mockResolvedValue(undefined),
      userIsAdmin: jest.fn().mockResolvedValue(true),
      kontorka: jest.fn().mockResolvedValue(undefined),
    };
    translate = { t: jest.fn((key: string) => key) };
    update = new TelegramUpdate(telegramService as any, {} as any, {} as any, {} as any, {} as any, translate as any);
  });

  it("replies with the not-allowed message for non-admins", async () => {
    telegramService.userIsAdmin.mockResolvedValue(false);
    const ctx = makeCtx("/kontorka some text");

    await update.handleKontorka(ctx);

    expect(ctx.reply).toHaveBeenCalledWith("telegram.kontorka.not_allowed");
    expect(telegramService.kontorka).not.toHaveBeenCalled();
  });

  it("replies with the usage hint when no text is given", async () => {
    const ctx = makeCtx("/kontorka");

    await update.handleKontorka(ctx);

    expect(ctx.reply).toHaveBeenCalledWith("telegram.kontorka.usage");
    expect(telegramService.kontorka).not.toHaveBeenCalled();
  });

  it("passes an empty mood for the plain command", async () => {
    const ctx = makeCtx("/kontorka some text");

    await update.handleKontorka(ctx);

    expect(telegramService.kontorka).toHaveBeenCalledWith(ctx, "some text", "");
  });

  it("passes the mood suffix to the service", async () => {
    const ctx = makeCtx("/kontorka-excited some text");

    await update.handleKontorka(ctx);

    expect(telegramService.kontorka).toHaveBeenCalledWith(ctx, "some text", "excited");
  });

  it("passes an unrecognized mood through for the neutral fallback", async () => {
    const ctx = makeCtx("/kontorka-sparkle some text");

    await update.handleKontorka(ctx);

    expect(telegramService.kontorka).toHaveBeenCalledWith(ctx, "some text", "sparkle");
  });

  it("handles the bot mention form", async () => {
    const ctx = makeCtx("/kontorka-somber@IceMelterBot some text");

    await update.handleKontorka(ctx);

    expect(telegramService.kontorka).toHaveBeenCalledWith(ctx, "some text", "somber");
  });
});
