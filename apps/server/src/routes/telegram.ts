import { Hono } from "hono";
import { safeEqual } from "../auth/tokens";
import type { TgUpdate } from "../channels/telegram/api";
import type { UpdateHandler } from "../channels/telegram/updates";
import { apiError } from "../http/errors";

export const TELEGRAM_WEBHOOK_PATH = "/telegram/webhook";

/**
 * Receives Telegram updates when TELEGRAM_UPDATES=webhook. Telegram echoes the
 * secret registered with setWebhook in a header, which proves the request is
 * genuine. Handler errors are logged, not returned: a non-2xx makes Telegram
 * redeliver the same update over and over.
 */
export function telegramRoutes(deps: { secret: string; handle: UpdateHandler }) {
  const app = new Hono();
  app.post(TELEGRAM_WEBHOOK_PATH, async (c) => {
    const given = c.req.header("x-telegram-bot-api-secret-token") ?? "";
    if (!safeEqual(given, deps.secret)) {
      return apiError(c, 401, "unauthorized", "Bad webhook secret");
    }
    const update = await c.req.json<TgUpdate>().catch(() => null);
    if (update) {
      try {
        await deps.handle(update);
      } catch (err) {
        console.error("telegram update failed", err);
      }
    }
    return c.json({ ok: true });
  });
  return app;
}
