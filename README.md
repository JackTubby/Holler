# 📣 Holler

[![CI](https://github.com/JackTubby/Holler/actions/workflows/ci.yml/badge.svg)](https://github.com/JackTubby/Holler/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/holler-sdk?label=holler-sdk)](https://www.npmjs.com/package/holler-sdk)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**A self-hosted reminder service for your own apps.** Your apps push reminders to Holler over HTTP. Holler decides when you hear about them, sends them to Telegram (or any webhook), retries when delivery fails, and tracks done and snoozed in one dashboard.

> Apps decide **what** matters. Holler decides **when** and **how** you hear about it.

<!-- Demo GIF: a Telegram reminder arriving, "Done" pressed, the dashboard updating. -->

![Holler dashboard](docs/images/dashboard-list.png)

## Why

Personal apps are good at knowing what needs doing and bad at telling you. A finance app knows a card payment is due on the 15th, but if you haven't opened it in three weeks, that knowledge is useless. Building notifications into every app means rebuilding scheduling, retries, snoozing and a "did I already send this?" table each time.

Holler is that layer, written once. It knows nothing about finance or any other domain. An app sends something like "Pay Barclaycard £250, due 15 Dec, nudge me on the 12th and the 15th", and Holler handles the rest:

- **Idempotent pushes.** Send the same reminder on every run of a daily job; Holler works out whether anything changed.
- **Telegram with buttons.** ✅ Done, 💤 Snooze 1d, Open ↗, right in the chat.
- **One dashboard** for every reminder from every app, with filters, actions and a delivery log.
- **Reliable delivery.** Retries with backoff, an attempt log, and overlapping schedulers that never double-send.
- **Runs anywhere.** One container and any Postgres: a VPS, a Raspberry Pi behind your router, a container platform, or serverless plus a cron.

## Quickstart

```sh
git clone https://github.com/JackTubby/Holler.git && cd Holler
cp .env.example .env              # set DASHBOARD_PASSWORD, and Telegram if you like
docker compose up -d              # Holler + Postgres; migrations run on startup
docker compose exec holler bun run holler source:create my-app   # prints an API token
```

Push your first reminder:

```sh
curl -X POST http://localhost:3000/v1/reminders \
  -H "Authorization: Bearer hlr_…" -H "Content-Type: application/json" \
  -d '{ "key": "card:2026-12", "title": "Pay Barclaycard £250", "dueAt": "2026-12-15",
        "notifyAt": ["2026-12-12T09:00:00Z", "2026-12-15T08:00:00Z"] }'
```

Check every channel works end to end with `docker compose exec holler bun run holler test`, then open http://localhost:3000/dashboard. To connect Telegram, follow the [Docker guide](docs/deploy/docker.md#3-connect-telegram).

## From your code

```sh
npm install holler-sdk
```

```ts
import { Holler } from "holler-sdk";

const holler = new Holler({
  baseUrl: "https://holler.example.com",
  token: process.env.HOLLER_TOKEN!,
});

await holler.upsert({
  key: "payment:2026-12:barclaycard", // one key per obligation; resend freely
  title: "Pay Barclaycard £250",
  dueAt: "2026-12-15",
  notifyAt: [new Date("2026-12-12T09:00:00Z")],
  link: "https://finance.example.com/payments/barclaycard",
  priority: "high",
});

await holler.resolve("payment:2026-12:barclaycard"); // the app saw it was paid
```

The SDK has no dependencies, retries safely, and includes `verifyWebhook()`. See the [SDK README](packages/sdk/README.md), and [examples/finance-app](examples/finance-app/) for a complete daily job.

## How it works

```mermaid
flowchart LR
  subgraph apps[Your apps]
    A1[finance app]
    A2[price watcher]
  end
  A1 & A2 -- "SDK / HTTP<br/>upsert · resolve" --> API

  subgraph holler[Holler]
    API[Reminders API] --> DB[(Postgres)]
    S["Scheduler<br/>claim → check → send → record"] <--> DB
    D[Dashboard] <--> DB
    TW[Telegram updates] --> DB
  end

  T["internal loop<br/>or any cron → /internal/tick"] --> S
  S --> TG[Telegram]
  S --> WH[Webhook → Discord, ntfy, …]
  TG -- "Done / Snooze" --> TW
```

### The reminder lifecycle

A reminder is `open`, `snoozed` or `done`. Each scheduled send is its own row (`pending → sending → sent | failed | cancelled`), and every attempt is logged.

| Event                              | Result                                                                                                      |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| New key                            | `open`. Each future `notifyAt` becomes a send; with none, one send right away.                              |
| Same content again                 | Nothing changes (`changed: false`).                                                                         |
| Content or times change while open | Content updated; future sends replaced. A time that was already sent is never sent again.                   |
| Snooze until _t_                   | `snoozed`. Sends before _t_ are cancelled and one is queued at _t_. When it goes out, the reminder reopens. |
| Done (you) or resolve (the app)    | `done`. Pending sends are cancelled. Safe to repeat, even for unknown keys.                                 |
| Upsert of a done reminder          | **Stays done**, unless its `dueAt` changed: a new due date is a new obligation, so it reopens.              |

The rules live in one module of pure functions, [`domain/reminder.ts`](apps/server/src/domain/reminder.ts), tested without a database.

### Delivery guarantees

- **No double sends from overlapping schedulers.** The scheduler claims due sends with one `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)` statement, which puts a lease on each row. Run several instances, or have a cron overlap a slow tick: each send is claimed by exactly one worker. The tests run three concurrent schedulers against 50 due sends and check that each goes out once.
- **At-least-once, honestly.** If a worker dies after sending but before recording it, the lease expires and the send is retried, so you could get a message twice. The alternative is losing it. Results are written behind a fencing check, so a slow worker can't overwrite a newer claim.
- **Retries:** 1m, 5m, 30m, 2h, then the send is marked failed. Its error shows in the dashboard with a Retry button. Errors that won't fix themselves, such as a blocked bot, fail at once.
- **Last-moment checks:** just before sending, the scheduler re-reads the reminder, so a reminder resolved a second ago isn't sent.

## Channels

| Channel      | Turned on by                             | Notes                                                                                                                                    |
| ------------ | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Telegram** | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Buttons update the message in place. Long polling by default (no public URL needed), or webhooks for serverless. Only your chat can act. |
| **Webhook**  | `WEBHOOK_URL`, `WEBHOOK_SECRET`          | Signed JSON POST (HMAC-SHA256, replay-protected). See [docs/webhooks.md](docs/webhooks.md).                                              |

A channel is one class implementing `send(message) → { ok } | { ok: false, error, retryable }` ([`channels/types.ts`](apps/server/src/channels/types.ts)). Scheduling, retries and logging are handled for it.

## Deploying

| Where                                                 | Guide                                                  |
| ----------------------------------------------------- | ------------------------------------------------------ |
| A VPS, home server or anything with Docker            | [docs/deploy/docker.md](docs/deploy/docker.md)         |
| Fly.io, Railway, Render and other container platforms | [docs/deploy/paas.md](docs/deploy/paas.md)             |
| Serverless functions plus any cron                    | [docs/deploy/serverless.md](docs/deploy/serverless.md) |

The image is `ghcr.io/jacktubby/holler` (amd64, arm64). All settings are environment variables: [docs/configuration.md](docs/configuration.md).

## API

|                                            |                                                        |
| ------------------------------------------ | ------------------------------------------------------ |
| `POST /v1/reminders`                       | Create or update by key. `201` created, `200` updated. |
| `GET /v1/reminders?status=&limit=&cursor=` | List this app's reminders, newest-updated first.       |
| `GET /v1/reminders/:key`                   | One reminder.                                          |
| `POST /v1/reminders/:key/resolve`          | Mark handled. Always `200`.                            |
| `POST /v1/reminders/:key/snooze`           | `{ "until": "…" }`.                                    |

Authenticate with `Authorization: Bearer <token>`, one token per app. Tokens are stored as SHA-256 hashes and can be rotated or revoked with the CLI. Every error is `{ "error": { "code", "message", "details"? } }`. The interactive reference is served at **`/docs`**, generated from the same schemas that validate requests (`/openapi.json`).

Admin CLI: `bun run holler test [--in 2m] | migrate | source:create <name> | source:list | source:rotate <name> | source:revoke <name> | telegram:chat-id | telegram:set-webhook`.

## Development

Needs [Bun](https://bun.sh) 1.3+ and Docker.

```sh
bun install
docker compose up -d db    # Postgres on localhost:5433
cp .env.example .env
bun run dev                # server with reload on :3000
bun test                   # unit + integration tests against real Postgres
bun run lint && bun run typecheck
```

```
apps/server/            the service: Hono API, scheduler, channels, dashboard, CLI
  src/domain/           reminder state machine and time handling (pure)
  src/delivery/         runTick, leases, backoff, in-process scheduler
  src/channels/         Telegram, webhook, and the Channel interface
  src/dashboard/        server-rendered JSX, no client JavaScript
packages/schema/        zod schemas shared by the server, the OpenAPI doc and the SDK contract test
packages/sdk/           holler-sdk on npm
examples/finance-app/   a real-world daily job
```

**Design choices:**

- **No time library:** timezone handling uses `Intl`, and it's tested across DST changes.
- **Plain forms in the dashboard,** so it works without JavaScript.
- **Portable server code:** the server avoids Bun-only APIs, so the serverless bundle runs under Node. CI checks this.
- **Contract test for the SDK:** the SDK declares its own types, so it ships with no dependencies, and a compile-time test fails CI if they drift from the server's schemas.

## License

[MIT](LICENSE)
