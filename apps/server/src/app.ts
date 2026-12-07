import { OpenAPIHono } from "@hono/zod-openapi";
import { Scalar } from "@scalar/hono-api-reference";
import { HTTPException } from "hono/http-exception";
import type { Config } from "./config";
import type { Db } from "./db/client";
import { type Clock, systemClock } from "./domain/time";
import { apiError } from "./http/errors";
import { v1Routes } from "./routes/v1";
import { createReminderService } from "./services/reminders";
import { createSourceService } from "./services/sources";

export interface AppDeps {
  config: Pick<Config, "timeZone">;
  db: Db;
  clock?: Clock;
  /** Names of enabled delivery channels. */
  channels?: () => string[];
}

export const API_VERSION = "0.1.0";

export function createApp({ config, db, clock = systemClock, channels = () => [] }: AppDeps) {
  const sources = createSourceService(db);
  const reminders = createReminderService({ db, clock, timeZone: config.timeZone, channels });

  const app = new OpenAPIHono();

  app.get("/healthz", (c) => c.json({ ok: true }));
  app.route("/", v1Routes({ reminders, sources }));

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
      // Malformed JSON bodies and the like.
      return err.status >= 500
        ? apiError(c, err.status, "internal", err.message)
        : apiError(c, 400, "invalid_request", err.message || "Bad request");
    }
    console.error(err);
    return apiError(c, 500, "internal", "Internal server error");
  });

  return { app, services: { sources, reminders } };
}
