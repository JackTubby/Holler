import { createApp } from "./app";
import type { Channel } from "./channels/types";
import { ConfigError, loadConfig } from "./config";
import { createDb, runMigrations } from "./db/client";
import { startScheduler } from "./delivery/scheduler";

function boot() {
  try {
    return loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
}

const config = boot();
const { db, close } = createDb({ url: config.databaseUrl, prepare: config.databasePrepare });
if (config.autoMigrate) await runMigrations(db);

// Channels are registered here once they exist (Telegram, webhook).
const channels: Channel[] = [];
if (channels.length === 0) {
  console.warn("no delivery channels configured: reminders are stored but nothing is sent");
}

const BATCH_SIZE = 20;
const { app, tick } = createApp({ config, db, channels, batchSize: BATCH_SIZE });

const scheduler =
  config.scheduler === "internal"
    ? startScheduler({ tick, intervalMs: config.tickIntervalMs, batchSize: BATCH_SIZE })
    : null;

async function shutdown(signal: string) {
  console.log(`${signal}: shutting down`);
  await scheduler?.stop();
  await close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

console.log(
  `holler listening on :${config.port} (timezone ${config.timeZone}, scheduler ${config.scheduler})`,
);

export default { port: config.port, fetch: app.fetch };
