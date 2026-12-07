import {
  apiError as apiErrorSchema,
  listRemindersQuery,
  listRemindersResult,
  reminderKey,
  reminderResult,
  resolveReminderResult,
  snoozeInput,
  upsertReminderInput,
  upsertReminderResult,
} from "@holler/schema";
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import * as z from "zod";
import { bearerToken } from "../auth/tokens";
import type { SourceRow } from "../db/schema";
import { DomainError } from "../domain/reminder";
import { apiError, errorBody } from "../http/errors";
import { toApiReminder } from "../http/serialize";
import { InvalidCursorError, type ReminderService } from "../services/reminders";
import type { SourceService } from "../services/sources";

export type V1Env = { Variables: { source: SourceRow } };

const json = <T extends z.ZodType>(schema: T, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const errors = {
  401: json(apiErrorSchema, "Missing, invalid or revoked token"),
  422: json(apiErrorSchema, "The request failed validation"),
};
const keyParams = z.object({ key: reminderKey });
const security = [{ bearerAuth: [] }];
const tags = ["Reminders"];

const upsertRoute = createRoute({
  method: "post",
  path: "/v1/reminders",
  tags,
  security,
  summary: "Create or update a reminder",
  description:
    "Idempotent by `(source, key)`: send the same reminder as often as you like. " +
    "A reminder the user marked done stays done unless its `dueAt` changes.",
  request: { body: { required: true, ...json(upsertReminderInput, "The reminder") } },
  responses: {
    200: json(upsertReminderResult, "Updated an existing reminder"),
    201: json(upsertReminderResult, "Created a new reminder"),
    ...errors,
  },
});

const listRoute = createRoute({
  method: "get",
  path: "/v1/reminders",
  tags,
  security,
  summary: "List this source's reminders",
  request: { query: listRemindersQuery },
  responses: { 200: json(listRemindersResult, "Newest-updated first"), ...errors },
});

const getRoute = createRoute({
  method: "get",
  path: "/v1/reminders/{key}",
  tags,
  security,
  summary: "Get one reminder",
  request: { params: keyParams },
  responses: {
    200: json(reminderResult, "The reminder"),
    404: json(apiErrorSchema, "No reminder has this key"),
    ...errors,
  },
});

const resolveRoute = createRoute({
  method: "post",
  path: "/v1/reminders/{key}/resolve",
  tags,
  security,
  summary: "Resolve a reminder",
  description:
    "The app says the reminder is handled. Safe to repeat, and succeeds for unknown keys.",
  request: { params: keyParams },
  responses: { 200: json(resolveReminderResult, "Resolved, or nothing to resolve"), ...errors },
});

const snoozeRoute = createRoute({
  method: "post",
  path: "/v1/reminders/{key}/snooze",
  tags,
  security,
  summary: "Snooze a reminder",
  description: "Holds every send until `until`, then sends once and reopens the reminder.",
  request: { params: keyParams, body: { required: true, ...json(snoozeInput, "Snooze until") } },
  responses: {
    200: json(reminderResult, "Snoozed"),
    404: json(apiErrorSchema, "No reminder has this key"),
    409: json(apiErrorSchema, "The reminder is done and can't be snoozed"),
    ...errors,
  },
});

export function v1Routes(deps: { reminders: ReminderService; sources: SourceService }) {
  const app = new OpenAPIHono<V1Env>({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json(
          errorBody("invalid_request", "Request failed validation", z.treeifyError(result.error)),
          422,
        );
      }
    },
  });

  app.openAPIRegistry.registerComponent("securitySchemes", "bearerAuth", {
    type: "http",
    scheme: "bearer",
    description: "A source token from `holler source:create <name>`",
  });

  app.use("/v1/*", async (c, next) => {
    const token = bearerToken(c.req.header("authorization"));
    const source = token ? await deps.sources.authenticate(token) : null;
    if (!source) return apiError(c, 401, "unauthorized", "Missing, invalid or revoked token");
    c.set("source", source);
    await next();
  });

  app.openapi(upsertRoute, async (c) => {
    const source = c.get("source");
    const result = await deps.reminders.upsert(source.id, c.req.valid("json"));
    const body = { ...result, reminder: toApiReminder(result.reminder, source.name) };
    return result.created ? c.json(body, 201) : c.json(body, 200);
  });

  app.openapi(listRoute, async (c) => {
    const source = c.get("source");
    const { status, limit, cursor } = c.req.valid("query");
    try {
      const page = await deps.reminders.list({ sourceId: source.id, status, limit, cursor });
      return c.json(
        {
          reminders: page.rows.map((r) => toApiReminder(r, source.name)),
          nextCursor: page.nextCursor,
        },
        200,
      );
    } catch (err) {
      if (err instanceof InvalidCursorError) {
        return c.json(errorBody("invalid_request", err.message), 422);
      }
      throw err;
    }
  });

  app.openapi(getRoute, async (c) => {
    const source = c.get("source");
    const row = await deps.reminders.get({ sourceId: source.id, key: c.req.valid("param").key });
    if (!row) return c.json(errorBody("not_found", "No reminder has this key"), 404);
    return c.json({ reminder: toApiReminder(row, source.name) }, 200);
  });

  app.openapi(resolveRoute, async (c) => {
    const source = c.get("source");
    const key = c.req.valid("param").key;
    const row = await deps.reminders.close({ sourceId: source.id, key }, "source");
    return c.json(
      { resolved: row !== null, reminder: row ? toApiReminder(row, source.name) : null },
      200,
    );
  });

  app.openapi(snoozeRoute, async (c) => {
    const source = c.get("source");
    const key = c.req.valid("param").key;
    try {
      const row = await deps.reminders.snooze(
        { sourceId: source.id, key },
        new Date(c.req.valid("json").until),
      );
      if (!row) return c.json(errorBody("not_found", "No reminder has this key"), 404);
      return c.json({ reminder: toApiReminder(row, source.name) }, 200);
    } catch (err) {
      if (err instanceof DomainError) {
        return err.code === "reminder_closed"
          ? c.json(errorBody(err.code, err.message), 409)
          : c.json(errorBody(err.code, err.message), 422);
      }
      throw err;
    }
  });

  return app;
}
