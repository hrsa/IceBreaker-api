import { EmailService } from "../src/email/email.service";
import { SendEmailEvent } from "../src/email/events/send-email.event";
import { EmailTemplatesService } from "../src/email/email-templates.service";
import { ResendService } from "nestjs-resend";

describe("EmailService", () => {
  let service: EmailService;
  let resend: { send: jest.Mock };
  let templates: { getPasswordResetTemplate: jest.Mock };

  const template = { from: "IceMelter <noreply@example.com>", subject: "Reset your password", html: "<p>link</p>" };

  beforeEach(() => {
    resend = { send: jest.fn().mockResolvedValue({}) };
    templates = { getPasswordResetTemplate: jest.fn().mockReturnValue(template) };
    service = new EmailService(resend as unknown as ResendService, templates as unknown as EmailTemplatesService);
  });

  it("sends the password reset template on change-password events", async () => {
    await service.handleSendEmailEvent(
      new SendEmailEvent("change-password", "user@example.com", { resetLink: "https://app.example.com/reset?t=1" })
    );

    expect(templates.getPasswordResetTemplate).toHaveBeenCalledWith("https://app.example.com/reset?t=1");
    expect(resend.send).toHaveBeenCalledWith({
      from: template.from,
      to: "user@example.com",
      subject: template.subject,
      html: template.html,
    });
  });

  it("does not send anything for unhandled email types", async () => {
    await service.handleSendEmailEvent(
      new SendEmailEvent("welcome", "user@example.com", { confirmLink: "https://app.example.com/confirm?t=1" })
    );

    expect(resend.send).not.toHaveBeenCalled();
  });
});
