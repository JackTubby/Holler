import { describe, expect, test } from "bun:test";
import { ConfigError, loadConfig } from "../src/config";

const base = { DATABASE_URL: "postgres://localhost/holler" };

describe("loadConfig", () => {
  test("applies defaults with only DATABASE_URL", () => {
    expect(loadConfig(base)).toMatchObject({
      port: 3000,
      timeZone: "UTC",
      locale: "en-GB",
      scheduler: "internal",
      autoMigrate: true,
      databasePrepare: true,
      telegram: null,
      webhook: null,
    });
  });

  test("treats empty values as unset", () => {
    expect(
      loadConfig({ ...base, TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "" }).telegram,
    ).toBeNull();
  });

  test("enables Telegram and the webhook channel from their variables", () => {
    const config = loadConfig({
      ...base,
      TELEGRAM_BOT_TOKEN: "123:abc",
      TELEGRAM_CHAT_ID: "-100123",
      WEBHOOK_URL: "https://hooks.example.com/in",
      WEBHOOK_SECRET: "0123456789abcdef",
      DATABASE_PREPARE: "false",
    });
    expect(config.telegram).toEqual({
      botToken: "123:abc",
      chatId: "-100123",
      updates: "polling",
      webhookSecret: null,
    });
    expect(config.webhook).toEqual({
      url: "https://hooks.example.com/in",
      secret: "0123456789abcdef",
    });
    expect(config.databasePrepare).toBe(false);
  });

  test.each([
    [{}, "DATABASE_URL"],
    [{ ...base, HOLLER_TIMEZONE: "Mars/Base" }, "HOLLER_TIMEZONE"],
    [{ ...base, HOLLER_SCHEDULER: "external" }, "TICK_SECRET"],
    [{ ...base, TELEGRAM_BOT_TOKEN: "123:abc" }, "TELEGRAM_CHAT_ID"],
    [
      { ...base, TELEGRAM_BOT_TOKEN: "1:a", TELEGRAM_CHAT_ID: "1", TELEGRAM_UPDATES: "webhook" },
      "TELEGRAM_WEBHOOK_SECRET",
    ],
    [{ ...base, WEBHOOK_URL: "https://x.example.com" }, "WEBHOOK_SECRET"],
  ])("rejects %p, naming %s", (env, field) => {
    expect(() => loadConfig(env)).toThrow(ConfigError);
    expect(() => loadConfig(env)).toThrow(field);
  });
});
