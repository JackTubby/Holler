/**
 * Wires config, database, channels and the HTTP app together. Shared by the
 * long-running server (main.ts) and the serverless handler (serverless.ts).
 */
import { createApp } from "./app";
import { buildChannels } from "./channels/registry";
import { type Config, ConfigError } from "./config";
import { createDb } from "./db/client";

export const BATCH_SIZE = 20;

export function bootstrap(config: Config, opts: { maxConnections?: number } = {}) {
  const { db, close } = createDb({
    url: config.databaseUrl,
    prepare: config.databasePrepare,
    max: opts.maxConnections,
  });
  const { channels, telegramApi } = buildChannels(config);
  const { app, tick, telegramUpdates } = createApp({
    config,
    db,
    channels,
    batchSize: BATCH_SIZE,
    telegram:
      config.telegram && telegramApi
        ? {
            api: telegramApi,
            chatId: config.telegram.chatId,
            webhookSecret:
              config.telegram.updates === "webhook" ? config.telegram.webhookSecret : null,
          }
        : null,
  });
  return { app, tick, telegramUpdates, telegramApi, channels, db, close };
}

/**
 * A function platform has no process that lives between requests, so nothing
 * can run on a timer there: scheduling and Telegram updates must arrive by HTTP.
 */
export function assertServerlessConfig(config: Config): void {
  const problems: string[] = [];
  if (config.scheduler !== "external") {
    problems.push("HOLLER_SCHEDULER must be external (and a cron must call POST /internal/tick)");
  }
  if (config.telegram?.updates === "polling") {
    problems.push(
      "TELEGRAM_UPDATES must be webhook or none (polling needs a long-running process)",
    );
  }
  if (problems.length > 0) {
    throw new ConfigError(
      `Invalid configuration for serverless:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
    );
  }
}
