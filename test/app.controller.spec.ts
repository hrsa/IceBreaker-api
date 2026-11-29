import { ConfigService } from "@nestjs/config";
import { Response } from "express";
import { AppController } from "../src/app.controller";
import { AppService } from "../src/app.service";

describe("AppController", () => {
  let controller: AppController;
  let appService: { getHello: jest.Mock; logCoffee: jest.Mock };
  let configService: { getOrThrow: jest.Mock };

  beforeEach(() => {
    appService = { getHello: jest.fn().mockReturnValue("Welcome to IceMelter API!"), logCoffee: jest.fn() };
    configService = { getOrThrow: jest.fn().mockReturnValue("https://ko-fi.com/test") };
    controller = new AppController(appService as unknown as AppService, configService as unknown as ConfigService);
  });

  it("getHello returns the welcome message", () => {
    expect(controller.getHello()).toBe("Welcome to IceMelter API!");
  });

  it("health reports ok with a timestamp", () => {
    const result = controller.health();
    expect(result.status).toBe("ok");
    expect(new Date(result.timestamp).getTime()).not.toBeNaN();
  });

  it("coffee logs the buyer and redirects to the coffee link", () => {
    const res = { redirect: jest.fn() };
    const coffee = Buffer.from("Anton").toString("base64");
    controller.getBuyCoffee(coffee, res as unknown as Response);

    expect(appService.logCoffee).toHaveBeenCalledWith(coffee);
    expect(res.redirect).toHaveBeenCalledWith(303, "https://ko-fi.com/test");
  });
});
