import { Hono } from "hono";
import { bearerToken, safeEqual } from "../auth/tokens";
import type { TickResult } from "../delivery/tick";
import { apiError } from "../http/errors";

/**
 * `POST /internal/tick` runs scheduler passes until the backlog is clear (up to a
 * small cap). For deployments without a
 * long-running process (HOLLER_SCHEDULER=external): point any cron at it,
 * with `Authorization: Bearer $TICK_SECRET`, about once a minute.
 */
export function internalRoutes(deps: { tickSecret: string; tick: () => Promise<TickResult> }) {
  const app = new Hono();
  app.post("/internal/tick", async (c) => {
    const token = bearerToken(c.req.header("authorization"));
    if (!token || !safeEqual(token, deps.tickSecret)) {
      return apiError(c, 401, "unauthorized", "Missing or invalid tick secret");
    }
    return c.json(await deps.tick());
  });
  return app;
}
