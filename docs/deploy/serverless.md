# Deploy on a serverless platform, plus any cron

On function platforms nothing runs between requests, so Holler is driven entirely over HTTP:

- **Scheduling:** `HOLLER_SCHEDULER=external`. A cron calls `POST /internal/tick` about once a minute; each call sends whatever is due.
- **Telegram:** `TELEGRAM_UPDATES=webhook`. Telegram posts button presses to `/telegram/webhook`.
- **Migrations:** run from your machine with `holler migrate`, not on cold start.

The entry point is [`apps/server/src/serverless.ts`](../../apps/server/src/serverless.ts). Its default export is a Hono app: `app.fetch` is a standard `(Request) => Response` handler. It refuses to start with settings that need a long-running process. For Node-based platforms, `bun --filter @holler/server build:node` bundles it into a single `apps/server/dist/serverless.mjs`, and CI runs that bundle under Node.

## 1. Database through a pooler

Many function instances may run at once, so connect through a connection pooler. Each instance holds one connection. With a transaction-mode pooler (PgBouncer, or Supabase's port 6543), set `DATABASE_PREPARE=false`. The scheduler's claim is a single `UPDATE … FOR UPDATE SKIP LOCKED` statement, which is safe in transaction mode.

```sh
DATABASE_URL=postgres://…:6543/postgres DATABASE_PREPARE=false bun run holler migrate
```

## 2. Settings

```sh
HOLLER_SCHEDULER=external
TICK_SECRET=…                    # 16+ random characters
HOLLER_BASE_URL=https://your-deployment.example.com
HOLLER_TIMEZONE=Europe/London
DATABASE_URL=…                   # the pooler URL
DATABASE_PREPARE=false           # if the pooler is in transaction mode
TELEGRAM_BOT_TOKEN=…
TELEGRAM_CHAT_ID=…
TELEGRAM_UPDATES=webhook
TELEGRAM_WEBHOOK_SECRET=…        # 16+ of A-Z a-z 0-9 _ -
DASHBOARD_PASSWORD=…
```

## 3. Deploy the handler

Platforms differ in how they pick up a handler, so check your platform's current documentation for Hono or for Web-standard Fetch handlers. As an example, on Vercel a catch-all function at the repo root can wrap the app with Hono's Vercel adapter:

```ts
// api/[[...route]].ts
import { handle } from "hono/vercel";
import app from "../apps/server/src/serverless";

export const GET = handle(app);
export const POST = handle(app);
```

(`hono` must be installed where that file can import it, e.g. `bun add hono` at the repo root.)

## 4. Register the Telegram webhook

Once deployed, with the same settings in your shell:

```sh
bun run holler telegram:set-webhook   # registers $HOLLER_BASE_URL/telegram/webhook
```

## 5. Add a cron

Anything that can make an HTTP request on a schedule will do: a free service such as cron-job.org, a GitHub Actions schedule, a systemd timer, a Kubernetes CronJob, or the platform's own cron feature.

```sh
curl -fsS -X POST https://your-deployment.example.com/internal/tick \
  -H "Authorization: Bearer $TICK_SECRET"
# {"claimed":1,"sent":1,"retrying":0,"failed":0,"cancelled":0}
```

Once a minute is a good rate; notifications go out at most one interval late. Each call works through up to five batches of 20 due sends.

## Example: a free personal setup

A small Vercel project (Hobby plan), a free Supabase Postgres (transaction pooler on port 6543, `DATABASE_PREPARE=false`), and a cron-job.org job calling `/internal/tick` every minute. Note that Supabase pauses free projects after a period of inactivity; check that your tick traffic keeps it awake, or use another Postgres host.
