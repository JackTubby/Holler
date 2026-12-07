/**
 * Holler as a single Fetch handler, for function platforms (Vercel and the
 * like). Nothing runs between requests, so:
 *   - HOLLER_SCHEDULER=external, with a cron calling POST /internal/tick;
 *   - TELEGRAM_UPDATES=webhook (or none);
 *   - migrations run from the CLI (`holler migrate`), not on cold start.
 *
 * The default export is a Hono app: platforms that accept one can use it as
 * is, and `app.fetch` is a standard `(Request) => Response` handler for the rest.
 */
import { assertServerlessConfig, bootstrap } from "./bootstrap";
import { loadConfig } from "./config";

const config = loadConfig();
assertServerlessConfig(config);

// One connection per instance: a platform may run many instances at once, so
// point DATABASE_URL at a pooler (and set DATABASE_PREPARE=false if it's in
// transaction mode).
const { app } = bootstrap(config, { maxConnections: 1 });

export default app;
