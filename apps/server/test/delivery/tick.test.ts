import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { asc, eq } from "drizzle-orm";
import { FakeChannel } from "../../src/channels/fake";
import { deliveryAttempts, notifications, reminders } from "../../src/db/schema";
import { MAX_ATTEMPTS } from "../../src/delivery/backoff";
import { runTick } from "../../src/delivery/tick";
import { testApp } from "../helpers/app";
import { setupTestDb, type TestDb } from "../helpers/db";

let t: TestDb;
let h: ReturnType<typeof testApp>;
let fake: FakeChannel;
let token: string;

const MIN = 60_000;

beforeAll(async () => {
  t = await setupTestDb();
});
beforeEach(async () => {
  await t.reset();
  fake = new FakeChannel();
  h = testApp(t, { channels: [fake], tickSecret: "tick-secret-0123456789" });
  token = (await h.services.sources.create("finance")).token;
});
afterAll(() => t.close());

/** Creates a reminder whose single send is due `inMs` from the test clock's now. */
async function reminderDueIn(inMs: number, key = "r1") {
  const at = new Date(h.clock().getTime() + inMs).toISOString();
  const res = await h.call("POST", "/v1/reminders", token, {
    key,
    title: `Reminder ${key}`,
    notifyAt: [at],
  });
  return res.json.reminder as { id: string };
}

async function notificationRows() {
  return t.db.select().from(notifications).orderBy(asc(notifications.scheduledFor));
}

const silent = () => {};

describe("runTick", () => {
  test("sends only what is due, once, and logs the attempt", async () => {
    await reminderDueIn(MIN, "later");
    await reminderDueIn(0, "now");

    expect(await h.tick()).toMatchObject({ claimed: 1, sent: 1 });
    expect(fake.sent.map((m) => m.reminder.key)).toEqual(["now"]);
    expect(fake.sent[0]).toMatchObject({
      attempt: 1,
      dashboardUrl: expect.stringMatching(/^https:\/\/holler\.test\/dashboard\/reminders\//),
      reminder: { source: "finance", title: "Reminder now" },
    });

    expect(await h.tick()).toMatchObject({ claimed: 0 });

    h.clock.advance(MIN);
    expect(await h.tick()).toMatchObject({ claimed: 1, sent: 1 });
    expect(fake.sent.map((m) => m.reminder.key)).toEqual(["now", "later"]);

    const attempts = await t.db.select().from(deliveryAttempts);
    expect(attempts.map((a) => [a.ok, a.externalId])).toEqual([
      [true, "fake-1"],
      [true, "fake-2"],
    ]);
    expect((await notificationRows()).map((n) => n.status)).toEqual(["sent", "sent"]);
  });

  test("retries a failed send with backoff, then succeeds", async () => {
    await reminderDueIn(0);
    fake.willReturn({ ok: false, error: "503 from upstream", retryable: true });

    expect(await h.tick()).toMatchObject({ claimed: 1, retrying: 1 });
    const [n] = await notificationRows();
    expect(n).toMatchObject({ status: "pending", attempts: 1, lastError: "503 from upstream" });
    expect(n?.nextAttemptAt.getTime()).toBe(h.clock().getTime() + MIN);

    h.clock.advance(MIN - 1);
    expect(await h.tick()).toMatchObject({ claimed: 0 });
    h.clock.advance(1);
    expect(await h.tick()).toMatchObject({ claimed: 1, sent: 1 });
    expect(fake.sent[0]?.attempt).toBe(2);
    expect((await notificationRows())[0]).toMatchObject({ status: "sent", lastError: null });
  });

  test(`gives up after ${MAX_ATTEMPTS} attempts and keeps the error`, async () => {
    await reminderDueIn(0);
    const fail = { ok: false as const, error: "down", retryable: true };
    fake.willReturn(...Array.from({ length: MAX_ATTEMPTS }, () => fail));

    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await h.tick();
      h.clock.advance(3 * 60 * MIN);
    }
    expect((await notificationRows())[0]).toMatchObject({
      status: "failed",
      attempts: MAX_ATTEMPTS,
      lastError: "down",
    });
    expect(await t.db.select().from(deliveryAttempts)).toHaveLength(MAX_ATTEMPTS);
    expect(await h.tick()).toMatchObject({ claimed: 0 });
  });

  test("a non-retryable error fails at once", async () => {
    await reminderDueIn(0);
    fake.willReturn({ ok: false, error: "chat not found", retryable: false });
    expect(await h.tick()).toMatchObject({ failed: 1 });
    expect((await notificationRows())[0]?.status).toBe("failed");
  });

  test("a thrown error is caught and retried", async () => {
    await reminderDueIn(0);
    fake.willReturn(new Error("socket hang up"));
    expect(await h.tick()).toMatchObject({ retrying: 1 });
    expect((await notificationRows())[0]?.lastError).toBe("socket hang up");
  });

  test("a send for a channel that is no longer configured fails", async () => {
    await reminderDueIn(0);
    const other = testApp(t, { channels: [new FakeChannel("other")] });
    expect(await other.tick()).toMatchObject({ failed: 1 });
    expect((await notificationRows())[0]?.lastError).toMatch(/not configured/);
  });

  test("a send claimed just before the reminder was closed is cancelled", async () => {
    const r = await reminderDueIn(0);
    await t.db
      .update(reminders)
      .set({ status: "done", closedBy: "user" })
      .where(eq(reminders.id, r.id));
    expect(await h.tick()).toMatchObject({ claimed: 1, cancelled: 1 });
    expect(fake.sent).toEqual([]);
  });

  test("the send at the end of a snooze reopens the reminder", async () => {
    await reminderDueIn(10 * MIN);
    const until = new Date(h.clock().getTime() + 60 * MIN).toISOString();
    await h.call("POST", "/v1/reminders/r1/snooze", token, { until });

    h.clock.advance(10 * MIN);
    expect(await h.tick()).toMatchObject({ claimed: 0 });

    h.clock.advance(50 * MIN);
    expect(await h.tick()).toMatchObject({ sent: 1 });
    const reminder = (await h.call("GET", "/v1/reminders/r1", token)).json.reminder;
    expect(reminder).toMatchObject({ status: "open", snoozeUntil: null });
  });

  test("a send whose worker died is retaken once its lease expires", async () => {
    await reminderDueIn(0);
    // Simulate a worker that claimed the row and then crashed.
    await t.db
      .update(notifications)
      .set({ status: "sending", attempts: 1, leaseUntil: new Date(h.clock().getTime() + 2 * MIN) });

    expect(await h.tick()).toMatchObject({ claimed: 0 });
    h.clock.advance(2 * MIN);
    expect(await h.tick()).toMatchObject({ claimed: 1, sent: 1 });
    expect((await notificationRows())[0]).toMatchObject({ status: "sent", attempts: 2 });
  });

  test("a stale worker's result does not overwrite a newer claim", async () => {
    await reminderDueIn(0);
    // A slow send: its lease expires mid-flight and another tick re-claims the row.
    fake.delayMs = 50;
    const slow = runTick({
      db: t.db,
      clock: h.clock,
      channels: [fake],
      timeZone: "UTC",
      baseUrl: null,
      leaseMs: 1,
      log: silent,
    });
    await Bun.sleep(10);
    h.clock.advance(1);
    const reclaimed = await t.db
      .update(notifications)
      .set({ attempts: 2, leaseUntil: new Date(h.clock().getTime() + MIN) })
      .returning();
    expect(reclaimed[0]?.status).toBe("sending");

    await slow;
    // The stale worker logged its attempt but left the newer claim alone.
    expect(await t.db.select().from(deliveryAttempts)).toHaveLength(1);
    expect((await notificationRows())[0]).toMatchObject({ status: "sending", attempts: 2 });
  });
});

describe("concurrency", () => {
  test("overlapping ticks deliver each due send exactly once", async () => {
    const COUNT = 50;
    for (let i = 0; i < COUNT; i++) await reminderDueIn(0, `k${i}`);
    fake.delayMs = 2;

    const worker = async () => {
      let total = 0;
      for (;;) {
        const r = await runTick({
          db: t.db,
          clock: h.clock,
          channels: [fake],
          timeZone: "UTC",
          baseUrl: null,
          batchSize: 5,
          log: silent,
        });
        total += r.sent;
        if (r.claimed === 0) return total;
      }
    };
    const perWorker = await Promise.all([worker(), worker(), worker()]);

    const keys = fake.sent.map((m) => m.reminder.key);
    expect(keys).toHaveLength(COUNT);
    expect(new Set(keys).size).toBe(COUNT);
    expect(perWorker.reduce((a, b) => a + b, 0)).toBe(COUNT);
    // The work really was shared, not done by one worker while the others idled.
    expect(perWorker.filter((n) => n > 0).length).toBeGreaterThan(1);
    expect(await t.db.select().from(deliveryAttempts)).toHaveLength(COUNT);
  });
});

describe("POST /internal/tick", () => {
  test("requires the tick secret and runs a pass", async () => {
    await reminderDueIn(0);
    expect((await h.call("POST", "/internal/tick")).status).toBe(401);
    expect((await h.call("POST", "/internal/tick", "wrong")).status).toBe(401);

    const res = await h.call("POST", "/internal/tick", "tick-secret-0123456789");
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ claimed: 1, sent: 1 });
  });

  test("is not mounted without a tick secret", async () => {
    const plain = testApp(t);
    expect((await plain.call("POST", "/internal/tick", "anything")).status).toBe(404);
  });
});
