import { createApp } from "./app";
import { ConfigError, loadConfig } from "./config";
import { createDb, runMigrations } from "./db/client";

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
const { db } = createDb({ url: config.databaseUrl, prepare: config.databasePrepare });
if (config.autoMigrate) await runMigrations(db);

const { app } = createApp({ config, db });

console.log(`holler listening on :${config.port} (timezone ${config.timeZone})`);

export default { port: config.port, fetch: app.fetch };
