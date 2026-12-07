import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { asc, eq } from "drizzle-orm";
import { notifications, reminders } from "../../src/db/schema";
import { testApp } from "../helpers/app";
import { setupTestDb, type TestDb } from "../helpers/db";

let t: TestDb;
let h: ReturnType<typeof testApp>;
let token: string;

beforeAll(async () => {
  t = await setupTestDb();
});
beforeEach(async () => {
  await t.reset();
  h = testApp(t);
  token = (await h.services.sources.create("finance")).token;
});
afterAll(() => t.close());

const card = {
  key: "payday-2026-12:barclaycard",
  title: "Pay Barclaycard £250",
  body: "Due 15 Dec · minimum £82",
  dueAt: "2026-12-15",
  notifyAt: ["2026-12-12T09:00:00Z", "2026-12-15T08:00:00Z"],
  link: "https://example.app/finance/payday",
};

async function sends(status?: string) {
  const rows = await t.db.select().from(notifications).orderBy(asc(notifications.scheduledFor));
  return rows
    .filter((r) => !status || r.status === status)
    .map((r) => `${r.status} ${r.scheduledFor.toISOString()}`);
}

describe("auth", () => {
  test.each([
    ["no token", undefined],
    ["an unknown token", "hlr_nope"],
  ])("rejects %s", async (_, tok) => {
    const res = await h.call("GET", "/v1/reminders", tok);
    expect(res.status).toBe(401);
    expect(res.json.error.code).toBe("unauthorized");
  });

  test("rejects a revoked token, and a rotated one's old token", async () => {
    const { token: other } = await h.services.sources.create("other");
    await h.services.sources.revoke("other");
    expect((await h.call("GET", "/v1/reminders", other)).status).toBe(401);

    const { token: fresh } = await h.services.sources.rotate("finance");
    expect((await h.call("GET", "/v1/reminders", token)).status).toBe(401);
    expect((await h.call("GET", "/v1/reminders", fresh)).status).toBe(200);
  });
});

describe("POST /v1/reminders", () => {
  test("creates a reminder and schedules its sends", async () => {
    const res = await h.call("POST", "/v1/reminders", token, card);
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({
      created: true,
      changed: true,
      reminder: {
        source: "finance",
        key: card.key,
        status: "open",
        dueAt: "2026-12-15T00:00:00.000Z",
        dueAllDay: true,
        priority: "normal",
        metadata: {},
      },
    });
    expect(await sends()).toEqual([
      "pending 2026-12-12T09:00:00.000Z",
      "pending 2026-12-15T08:00:00.000Z",
    ]);
  });

  test("is idempotent: an identical resend changes nothing", async () => {
    await h.call("POST", "/v1/reminders", token, card);
    h.clock.advance(60_000);
    const res = await h.call("POST", "/v1/reminders", token, card);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ created: false, changed: false });
    expect(await sends()).toHaveLength(2);
  });

  test("reads a date-only dueAt in the server's timezone", async () => {
    const res = await h.call("POST", "/v1/reminders", token, { ...card, dueAt: "2026-07-01" });
    expect(res.json.reminder.dueAt).toBe("2026-06-30T23:00:00.000Z");
  });

  test("a done reminder stays done on resend, and reopens when dueAt changes", async () => {
    await h.call("POST", "/v1/reminders", token, card);
    await h.call("POST", `/v1/reminders/${card.key}/resolve`, token);

    const resend = await h.call("POST", "/v1/reminders", token, { ...card, body: "new text" });
    expect(resend.json.reminder).toMatchObject({ status: "done", body: "new text" });
    expect(await sends("pending")).toEqual([]);

    const moved = await h.call("POST", "/v1/reminders", token, {
      ...card,
      dueAt: "2027-01-15",
      notifyAt: ["2027-01-12T09:00:00Z"],
    });
    expect(moved.json.reminder).toMatchObject({ status: "open", closedBy: null });
    expect(await sends("pending")).toEqual(["pending 2027-01-12T09:00:00.000Z"]);
  });

  test("two concurrent creates of the same key make one reminder", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => h.call("POST", "/v1/reminders", token, card)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
    expect(await t.db.select().from(reminders)).toHaveLength(1);
    expect(await sends()).toHaveLength(2);
  });

  test("keys are scoped to the source", async () => {
    const { token: other } = await h.services.sources.create("other");
    await h.call("POST", "/v1/reminders", token, card);
    const res = await h.call("POST", "/v1/reminders", other, card);
    expect(res.status).toBe(201);
    expect(await t.db.select().from(reminders)).toHaveLength(2);
  });

  test.each([
    ["a key with spaces", { ...card, key: "has spaces" }],
    ["an empty title", { ...card, title: "  " }],
    ["a non-http link", { ...card, link: "javascript:alert(1)" }],
    ["a notifyAt without an offset", { ...card, notifyAt: ["2026-12-12T09:00:00"] }],
  ])("rejects %s with 422", async (_, body) => {
    const res = await h.call("POST", "/v1/reminders", token, body);
    expect(res.status).toBe(422);
    expect(res.json.error.code).toBe("invalid_request");
  });

  test("rejects malformed JSON with 400", async () => {
    const res = await h.call("POST", "/v1/reminders", token, "{not json");
    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe("invalid_request");
  });
});

describe("POST /v1/reminders/:key/resolve", () => {
  test("closes the reminder and cancels its pending sends", async () => {
    await h.call("POST", "/v1/reminders", token, card);
    const res = await h.call("POST", `/v1/reminders/${card.key}/resolve`, token);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      resolved: true,
      reminder: { status: "done", closedBy: "source" },
    });
    expect(await sends("pending")).toEqual([]);
  });

  test("is safe to repeat and to call for an unknown key", async () => {
    await h.call("POST", "/v1/reminders", token, card);
    await h.call("POST", `/v1/reminders/${card.key}/resolve`, token);
    const again = await h.call("POST", `/v1/reminders/${card.key}/resolve`, token);
    expect(again.status).toBe(200);

    const unknown = await h.call("POST", "/v1/reminders/never-sent/resolve", token);
    expect(unknown.status).toBe(200);
    expect(unknown.json).toEqual({ resolved: false, reminder: null });
  });
});

describe("POST /v1/reminders/:key/snooze", () => {
  test("holds sends until the snooze ends, then queues one", async () => {
    await h.call("POST", "/v1/reminders", token, card);
    const res = await h.call("POST", `/v1/reminders/${card.key}/snooze`, token, {
      until: "2026-12-13T09:00:00Z",
    });
    expect(res.status).toBe(200);
    expect(res.json.reminder).toMatchObject({
      status: "snoozed",
      snoozeUntil: "2026-12-13T09:00:00.000Z",
    });
    expect(await sends("pending")).toEqual([
      "pending 2026-12-13T09:00:00.000Z",
      "pending 2026-12-15T08:00:00.000Z",
    ]);
  });

  test("404 for an unknown key, 409 when done, 422 when in the past", async () => {
    const until = { until: "2026-12-13T09:00:00Z" };
    expect((await h.call("POST", "/v1/reminders/nope/snooze", token, until)).status).toBe(404);

    await h.call("POST", "/v1/reminders", token, card);
    const past = await h.call("POST", `/v1/reminders/${card.key}/snooze`, token, {
      until: "2026-12-01T00:00:00Z",
    });
    expect(past.status).toBe(422);
    expect(past.json.error.code).toBe("snooze_in_past");

    await h.call("POST", `/v1/reminders/${card.key}/resolve`, token);
    const done = await h.call("POST", `/v1/reminders/${card.key}/snooze`, token, until);
    expect(done.status).toBe(409);
    expect(done.json.error.code).toBe("reminder_closed");
  });
});

describe("GET /v1/reminders", () => {
  test("pages newest-updated first, scoped to the source, filterable by status", async () => {
    for (let i = 0; i < 5; i++) {
      await h.call("POST", "/v1/reminders", token, { key: `k${i}`, title: `Reminder ${i}` });
      h.clock.advance(1000);
    }
    await h.call("POST", "/v1/reminders/k1/resolve", token);
    const { token: other } = await h.services.sources.create("other");
    await h.call("POST", "/v1/reminders", other, { key: "theirs", title: "Not mine" });

    const first = await h.call("GET", "/v1/reminders?limit=2", token);
    expect(first.json.reminders.map((r: { key: string }) => r.key)).toEqual(["k1", "k4"]);
    const second = await h.call(
      "GET",
      `/v1/reminders?limit=2&cursor=${first.json.nextCursor}`,
      token,
    );
    expect(second.json.reminders.map((r: { key: string }) => r.key)).toEqual(["k3", "k2"]);
    const third = await h.call(
      "GET",
      `/v1/reminders?limit=2&cursor=${second.json.nextCursor}`,
      token,
    );
    expect(third.json).toMatchObject({ nextCursor: null });
    expect(third.json.reminders.map((r: { key: string }) => r.key)).toEqual(["k0"]);

    const open = await h.call("GET", "/v1/reminders?status=done", token);
    expect(open.json.reminders.map((r: { key: string }) => r.key)).toEqual(["k1"]);
  });

  test("rejects a garbage cursor", async () => {
    const res = await h.call("GET", "/v1/reminders?cursor=garbage", token);
    expect(res.status).toBe(422);
  });

  test("GET /v1/reminders/:key returns one reminder or 404", async () => {
    await h.call("POST", "/v1/reminders", token, card);
    expect((await h.call("GET", `/v1/reminders/${card.key}`, token)).json.reminder.key).toBe(
      card.key,
    );
    expect((await h.call("GET", "/v1/reminders/nope", token)).status).toBe(404);
  });
});

describe("service endpoints", () => {
  test("healthz, OpenAPI document and unknown routes", async () => {
    expect((await h.call("GET", "/healthz")).json).toEqual({ ok: true });
    const doc = await h.call("GET", "/openapi.json");
    expect(Object.keys(doc.json.paths)).toContain("/v1/reminders/{key}/snooze");
    expect((await h.call("GET", "/nope")).status).toBe(404);
  });
});

describe("no channels configured", () => {
  test("reminders are still stored, with nothing scheduled", async () => {
    const quiet = testApp(t, { channels: [] });
    const { token: tok } = await quiet.services.sources.create("quiet");
    const res = await quiet.call("POST", "/v1/reminders", tok, card);
    expect(res.status).toBe(201);
    const rows = await t.db
      .select()
      .from(notifications)
      .where(eq(notifications.reminderId, res.json.reminder.id));
    expect(rows).toEqual([]);
  });
});
