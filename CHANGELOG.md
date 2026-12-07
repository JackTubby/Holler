# Changelog

All notable changes to the Holler server are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/). The SDK keeps its own changelog in
`packages/sdk/CHANGELOG.md`.

## [Unreleased]

### Added

- Reminders API (`/v1/reminders`): idempotent upsert by `(source, key)`, resolve, snooze, get and list, with per-app API tokens and an OpenAPI reference at `/docs`.
- Scheduler that claims due sends with leases (`FOR UPDATE SKIP LOCKED`), retries with backoff, and logs every delivery attempt. Runs in-process or from any cron via `POST /internal/tick`.
- Telegram channel with Done, Snooze 1d and Open buttons, by long polling or webhook.
- Signed webhook channel (HMAC-SHA256) for anything else.
- Web dashboard with password sessions, filters, actions and failed-send retry.
- Admin CLI: `migrate`, `source:create|list|rotate|revoke`, `telegram:chat-id`, `telegram:set-webhook`.
