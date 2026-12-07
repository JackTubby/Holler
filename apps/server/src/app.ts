import { OpenAPIHono } from "@hono/zod-openapi";
import { Scalar } from "@scalar/hono-api-reference";
import { HTTPException } from "hono/http-exception";
import type { TelegramApi } from "./channels/telegram/api";
import { createUpdateHandler } from "./channels/telegram/updates";
import type { Channel } from "./channels/types";
import type { Config } from "./config";
import { createDashboardQueries } from "./dashboard/queries";
import { dashboardRoutes } from "./dashboard/routes";
import type { Db } from "./db/client";
import { runTick, type TickResult } from "./delivery/tick";
import { type Clock, systemClock } from "./domain/time";
import { apiError } from "./http/errors";
import { internalRoutes } from "./routes/internal";
import { telegramRoutes } from "./routes/telegram";
import { v1Routes } from "./routes/v1";
import { createReminderService } from "./services/reminders";
import { createSourceService } from "./services/sources";

export interface AppDeps {
  config: Pick<Config, "timeZone"> &
    Partial<Pick<Config, "baseUrl" | "tickSecret" | "locale" | "dashboard">>;
  db: Db;
  clock?: Clock;
  /** Enabled delivery channels. Every send goes out on each of them. */
  channels?: Channel[];
  /** Claim size per scheduler pass. */
  batchSize?: number;
  /** Telegram button handling. `webhookSecret` mounts POST /telegram/webhook. */
  telegram?: { api: TelegramApi; chatId: string; webhookSecret: string | null } | null;
  /** Structured event log; defaults to JSON lines on stdout. */
  log?: (event: string, fields: Record<string, unknown>) => void;
}

/** Passes an HTTP-triggered tick may run before returning, so a backlog drains. */
const MAX_PASSES_PER_REQUEST = 5;

export const API_VERSION = "0.1.0";

export function createApp({
  config,
  db,
  clock = systemClock,
  channels = [],
  batchSize = 20,
  log,
  telegram,
}: AppDeps) {
  const sources = createSourceService(db);
  const reminders = createReminderService({
    db,
    clock,
    timeZone: config.timeZone,
    channels: () => channels.map((c) => c.name),
  });

  /** One scheduler pass. */
  const tick = () =>
    runTick({
      db,
      clock,
      channels,
      timeZone: config.timeZone,
      baseUrl: config.baseUrl ?? null,
      batchSize,
      log,
    });

  const app = new OpenAPIHono();

  app.get("/healthz", (c) => c.json({ ok: true }));
  app.get("/", (c) =>
    config.dashboard
      ? c.redirect("/dashboard", 302)
      : c.json({ name: "holler", docs: "/docs", openapi: "/openapi.json" }),
  );
  if (config.dashboard) {
    app.route(
      "/",
      dashboardRoutes({
        password: config.dashboard.password,
        sessionSecret: config.dashboard.sessionSecret,
        queries: createDashboardQueries(db),
        reminders,
        clock,
        timeZone: config.timeZone,
        locale: config.locale ?? "en-GB",
      }),
    );
  }
  app.route("/", v1Routes({ reminders, sources }));

  const telegramUpdates = telegram
    ? createUpdateHandler({
        api: telegram.api,
        chatId: telegram.chatId,
        reminders,
        clock,
        timeZone: config.timeZone,
        locale: config.locale ?? "en-GB",
        baseUrl: config.baseUrl ?? null,
      })
    : null;
  if (telegram?.webhookSecret && telegramUpdates) {
    app.route("/", telegramRoutes({ secret: telegram.webhookSecret, handle: telegramUpdates }));
  }
  if (config.tickSecret) {
    app.route(
      "/",
      internalRoutes({
        tickSecret: config.tickSecret,
        tick: async () => {
          const total: TickResult = { claimed: 0, sent: 0, retrying: 0, failed: 0, cancelled: 0 };
          for (let pass = 0; pass < MAX_PASSES_PER_REQUEST; pass++) {
            const r = await tick();
            for (const k of Object.keys(total) as (keyof TickResult)[]) total[k] += r[k];
            if (r.claimed < batchSize) break;
          }
          return total;
        },
      }),
    );
  }

  app.doc31("/openapi.json", {
    openapi: "3.1.0",
    info: {
      title: "Holler API",
      version: API_VERSION,
      description:
        "Push reminders from your apps; Holler decides when and how you hear about them.",
    },
  });
  app.get("/docs", Scalar({ url: "/openapi.json", pageTitle: "Holler API" }));

  app.notFound((c) => apiError(c, 404, "not_found", "Not found"));
  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      // Malformed JSON, a blocked cross-site form post, and the like.
      const status = err.status;
      if (status >= 500) return apiError(c, status, "internal", err.message);
      const code =
        status === 401 ? "unauthorized" : status === 403 ? "forbidden" : "invalid_request";
      return apiError(c, status, code, err.message || "Bad request");
    }
    console.error(err);
    return apiError(c, 500, "internal", "Internal server error");
  });

  return { app, tick, telegramUpdates, services: { sources, reminders } };
}
