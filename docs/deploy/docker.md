# Deploy with Docker (a VPS, a home server, anything with Docker)

This is the simplest setup: one container for Holler and one for Postgres. Holler's scheduler runs inside the process, and Telegram button presses arrive by long polling, so **the server needs no public URL**. A Raspberry Pi behind a home router works.

## 1. Get the files

```sh
git clone https://github.com/JackTubby/Holler.git && cd Holler
cp .env.example .env
```

Or skip the clone: you only need [`docker-compose.yml`](../../docker-compose.yml) and a `.env` file. Remove the `build: .` line to always use the published image.

## 2. Configure

In `.env`, set at least a timezone and a dashboard password:

```sh
HOLLER_TIMEZONE=Europe/London
DASHBOARD_PASSWORD=a-long-password-here
```

`DATABASE_URL` is set by the compose file. To use a Postgres you already run, set `DATABASE_URL` in `.env`, delete the `environment:` and `depends_on:` blocks from the `holler` service, and drop the `db` service.

Change the database password in `docker-compose.yml` if the Postgres port is reachable from outside the machine, or remove its `ports:` mapping.

## 3. Connect Telegram

1. Create a bot with [@BotFather](https://t.me/BotFather) and add its token to `.env` as `TELEGRAM_BOT_TOKEN`.
2. Send your bot any message in Telegram.
3. Find your chat id with a one-off container (the server itself won't start until the chat id is set):

   ```sh
   docker compose run --rm holler bun run holler telegram:chat-id
   # TELEGRAM_CHAT_ID=123456789   (last message: hi)
   ```

4. Add that line to `.env`.

## 4. Start, and add your first app

```sh
docker compose up -d
docker compose logs -f holler   # "holler listening on :3000 (… channels telegram)"
docker compose exec holler bun run holler test       # a real test reminder on every channel
docker compose exec holler bun run holler source:create finance   # prints the app's token
```

`holler test` reports each channel as delivered or shows the exact error, such as `chat not found`. The test reminder's buttons work like any other reminder's. Add `--in 2m` to check that scheduled sends arrive on time.

Migrations run on startup. The image is `ghcr.io/jacktubby/holler` (amd64 and arm64). To run your own build or a fork's image instead, set `HOLLER_IMAGE` in `.env`, or run `docker compose up -d --build` to build from this checkout.

## 5. Expose the dashboard (optional)

The dashboard and API listen on port 3000. To reach them from elsewhere, put a TLS-terminating reverse proxy in front, such as [Caddy](https://caddyserver.com/):

```
holler.example.com {
  reverse_proxy localhost:3000
}
```

Then set `HOLLER_BASE_URL=https://holler.example.com` so Telegram's "Open" buttons link to the dashboard.

## Upgrading and backups

```sh
docker compose pull && docker compose up -d   # migrations run on startup
docker compose exec db pg_dump -U holler holler > holler-$(date +%F).sql
```
