# Deploy on a container platform (Fly.io, Railway, Render, …)

Any platform that runs a Docker image as a long-lived service works the same way as the [Docker guide](docker.md), with the platform's managed Postgres (or any Postgres) instead of the `db` container.

1. **Image:** deploy `ghcr.io/jacktubby/holler:latest`, or point the platform at this repo's `Dockerfile`.
2. **Database:** set `DATABASE_URL`. If the platform gives you a transaction-mode pooler URL, also set `DATABASE_PREPARE=false`.
3. **Port:** the server listens on `PORT` (default 3000). Most platforms set `PORT` themselves.
4. **Health check:** `GET /healthz` returns `{"ok":true}`.
5. **Settings:** the rest of your settings as environment variables or secrets; see [configuration.md](../configuration.md). Set `HOLLER_BASE_URL` to the public URL the platform gives you.
6. **Keep it running:** the scheduler runs in-process, so the service must not scale to zero. Run at least one instance at all times. More than one is safe: sends are claimed atomically, so two instances never send the same notification.
7. **Admin commands:** run the CLI in the platform's shell or one-off command runner, e.g. `bun run holler source:create finance`.

If your platform does sleep idle services, either keep one instance warm or switch to `HOLLER_SCHEDULER=external` and call the tick endpoint from a cron, as in the [serverless guide](serverless.md).
