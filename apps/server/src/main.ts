/** Long-running server: HTTP, plus the scheduler loop and Telegram polling when enabled. */
import { BATCH_SIZE, bootstrap } from "./bootstrap";
import { startPolling } from "./channels/telegram/updates";
import { ConfigError, loadConfig } from "./config";
import { runMigrations } from "./db/client";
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
const { app, tick, telegramUpdates, telegramApi, channels, db, close } = bootstrap(config);
if (config.autoMigrate) await runMigrations(db);

if (channels.length === 0) {
  console.warn("no delivery channels configured: reminders are stored but nothing is sent");
}

const polling =
  config.telegram?.updates === "polling" && telegramApi && telegramUpdates
    ? startPolling({ api: telegramApi, handle: telegramUpdates })
    : null;

const scheduler =
  config.scheduler === "internal"
    ? startScheduler({ tick, intervalMs: config.tickIntervalMs, batchSize: BATCH_SIZE })
    : null;

async function shutdown(signal: string) {
  console.log(`${signal}: shutting down`);
  await Promise.all([scheduler?.stop(), polling?.stop()]);
  await close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

const channelNames = channels.map((c) => c.name).join(", ") || "none";
console.log(
  `holler listening on :${config.port} (timezone ${config.timeZone}, scheduler ${config.scheduler}, channels ${channelNames})`,
);

export default { port: config.port, fetch: app.fetch };
