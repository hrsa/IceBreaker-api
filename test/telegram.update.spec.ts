import { Context } from "telegraf";
import { TelegramUpdate } from "../src/telegram/telegram.update";
import { AppLanguage } from "../src/common/constants/app-language.enum";
import { KONTORKA_MOODS } from "../src/ai/kontorka-moods";

describe("TelegramUpdate /kontorka", () => {
  let update: TelegramUpdate;
  let telegramService: {
    deleteUserMessage: jest.Mock;
    userIsAdmin: jest.Mock;
    kontorka: jest.Mock;
    safeDeleteMessage: jest.Mock;
  };
  let stateFactory: { getState: jest.Mock };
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
      safeDeleteMessage: jest.fn().mockResolvedValue(true),
    };
    stateFactory = {
      getState: jest.fn(() => ({ next: jest.fn().mockResolvedValue(undefined), handle: jest.fn() })),
    };
    translate = { t: jest.fn((key: string) => key) };
    update = new TelegramUpdate(telegramService as any, stateFactory as any, {} as any, {} as any, {} as any, translate as any);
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
    const ctx = makeCtx("/kontorkaProud some text");

    await update.handleKontorka(ctx);

    expect(telegramService.kontorka).toHaveBeenCalledWith(ctx, "some text", "proud");
  });

  it("passes an unrecognized mood through for the neutral fallback", async () => {
    const ctx = makeCtx("/kontorkaSparkle some text");

    await update.handleKontorka(ctx);

    expect(telegramService.kontorka).toHaveBeenCalledWith(ctx, "some text", "sparkle");
  });

  it("keeps the old hyphen mood form working", async () => {
    const ctx = makeCtx("/kontorka-tired some text");

    await update.handleKontorka(ctx);

    expect(telegramService.kontorka).toHaveBeenCalledWith(ctx, "some text", "tired");
  });

  it("handles the bot mention form", async () => {
    const ctx = makeCtx("/kontorkaSomber@IceMelterBot some text");

    await update.handleKontorka(ctx);

    expect(telegramService.kontorka).toHaveBeenCalledWith(ctx, "some text", "somber");
  });

  it("routes kontorka-prefixed text from the text handler", async () => {
    const ctx = makeCtx("/kontorkaProud some text");

    await update.handleMessage(ctx);

    expect(telegramService.kontorka).toHaveBeenCalledWith(ctx, "some text", "proud");
    expect(stateFactory.getState).not.toHaveBeenCalled();
  });

  it("does not route other text to the kontorka handler", async () => {
    const ctx = makeCtx("just a message");

    await update.handleMessage(ctx);

    expect(telegramService.kontorka).not.toHaveBeenCalled();
    expect(stateFactory.getState).toHaveBeenCalled();
  });

  describe("/kontorka_moods", () => {
    it("replies with the not-allowed message for non-admins", async () => {
      telegramService.userIsAdmin.mockResolvedValue(false);
      const ctx = makeCtx("/kontorka_moods");

      await update.handleKontorkaMoods(ctx);

      expect(ctx.reply).toHaveBeenCalledWith("telegram.kontorka.not_allowed");
    });

    it("lists the moods for admins", async () => {
      const ctx = makeCtx("/kontorka_moods");

      await update.handleKontorkaMoods(ctx);

      expect(translate.t).toHaveBeenCalledWith("telegram.kontorka.moods", {
        args: { moods: KONTORKA_MOODS.join(", ") },
        lang: AppLanguage.ENGLISH,
      });
      expect(ctx.reply).toHaveBeenCalledWith("telegram.kontorka.moods");
    });

    it("routes the moods command from the text handler instead of the kontorka handler", async () => {
      const ctx = makeCtx("/kontorka_moods");

      await update.handleMessage(ctx);

      expect(telegramService.kontorka).not.toHaveBeenCalled();
      expect(ctx.reply).toHaveBeenCalledWith("telegram.kontorka.moods");
      expect(stateFactory.getState).not.toHaveBeenCalled();
    });
  });
});
