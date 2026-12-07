# Configuration

Holler is configured entirely through environment variables, checked once at startup. A bad value stops the server with a message naming the variable. An empty value (`FOO=` in a `.env` file) counts as unset. [`.env.example`](../.env.example) lists every variable with comments.

## Core

| Variable              | Default  |                                                                                                                                         |
| --------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`        | required | Any Postgres 14+.                                                                                                                       |
| `DATABASE_PREPARE`    | `true`   | Set to `false` behind a transaction-mode pooler (PgBouncer, Supabase/Supavisor port 6543), which can't hold prepared statements.        |
| `HOLLER_AUTO_MIGRATE` | `true`   | Apply pending migrations at startup. Turn off to run `holler migrate` yourself.                                                         |
| `PORT`                | `3000`   |                                                                                                                                         |
| `HOLLER_TIMEZONE`     | `UTC`    | IANA name, e.g. `Europe/London`. Date-only due dates (`2026-12-15`) mean midnight here, and messages and the dashboard show times here. |
| `HOLLER_LOCALE`       | `en-GB`  | BCP 47 locale for formatting dates in messages and the dashboard.                                                                       |
| `HOLLER_BASE_URL`     | none     | Public URL of this server. Used for "Open" links to the dashboard and for Telegram webhooks.                                            |

## Scheduler

| Variable                  | Default    |                                                                                                                                       |
| ------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `HOLLER_SCHEDULER`        | `internal` | `internal` runs the scheduler inside the server process. `external` turns it off and expects something to call `POST /internal/tick`. |
| `HOLLER_TICK_INTERVAL_MS` | `15000`    | How often the internal scheduler looks for due sends (minimum 1000).                                                                  |
| `TICK_SECRET`             | none       | 16+ characters. Enables `POST /internal/tick` (send it as `Authorization: Bearer …`). Required when the scheduler is `external`.      |

## Channels

A channel is on when its variables are set. Every reminder goes out on every enabled channel.

### Telegram

| Variable                  | Default   |                                                                                                                                                                 |
| ------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TELEGRAM_BOT_TOKEN`      | none      | From [@BotFather](https://t.me/BotFather).                                                                                                                      |
| `TELEGRAM_CHAT_ID`        | none      | Where messages go, and the only chat allowed to press buttons. Find it with `holler telegram:chat-id`.                                                          |
| `TELEGRAM_UPDATES`        | `polling` | How button presses reach Holler: `polling` (no public URL needed), `webhook` (for serverless; needs `HOLLER_BASE_URL` and `TELEGRAM_WEBHOOK_SECRET`) or `none`. |
| `TELEGRAM_WEBHOOK_SECRET` | none      | 16–256 characters of `A-Z a-z 0-9 _ -`. Telegram sends it back with every update.                                                                               |

### Webhook

| Variable         | Default |                                                                                           |
| ---------------- | ------- | ----------------------------------------------------------------------------------------- |
| `WEBHOOK_URL`    | none    | http(s) URL that receives a signed POST per notification. See [webhooks.md](webhooks.md). |
| `WEBHOOK_SECRET` | none    | 16+ characters, used to sign requests. Required with `WEBHOOK_URL`.                       |

## Dashboard

| Variable             | Default |                                                                                                                                     |
| -------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `DASHBOARD_PASSWORD` | none    | 12+ characters. Enables `/dashboard`.                                                                                               |
| `SESSION_SECRET`     | derived | 32+ characters for signing session cookies. By default it's derived from the password, so changing the password signs everyone out. |
