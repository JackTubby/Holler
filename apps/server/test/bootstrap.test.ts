import { describe, expect, test } from "bun:test";
import { assertServerlessConfig } from "../src/bootstrap";
import { ConfigError, loadConfig } from "../src/config";

const base = {
  DATABASE_URL: "postgres://localhost/holler",
  HOLLER_SCHEDULER: "external",
  TICK_SECRET: "0123456789abcdef",
};

describe("assertServerlessConfig", () => {
  test("accepts an external scheduler with Telegram webhooks", () => {
    const config = loadConfig({
      ...base,
      HOLLER_BASE_URL: "https://holler.example.com",
      TELEGRAM_BOT_TOKEN: "1:a",
      TELEGRAM_CHAT_ID: "1",
      TELEGRAM_UPDATES: "webhook",
      TELEGRAM_WEBHOOK_SECRET: "0123456789abcdef",
    });
    expect(() => assertServerlessConfig(config)).not.toThrow();
  });

  test("rejects anything that needs a long-running process", () => {
    const config = loadConfig({
      DATABASE_URL: base.DATABASE_URL,
      TELEGRAM_BOT_TOKEN: "1:a",
      TELEGRAM_CHAT_ID: "1",
    });
    expect(() => assertServerlessConfig(config)).toThrow(ConfigError);
    expect(() => assertServerlessConfig(config)).toThrow(/HOLLER_SCHEDULER[\s\S]*TELEGRAM_UPDATES/);
  });
});
