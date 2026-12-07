import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { notifications, reminders, sources } from "../../src/db/schema";
import { one, run, setupTestDb, type TestDb } from "../helpers/db";

let t: TestDb;
beforeAll(async () => {
  t = await setupTestDb();
});
beforeEach(() => t.reset());
afterAll(() => t.close());

async function seedReminder() {
  const source = one(
    await t.db
      .insert(sources)
      .values({ name: "finance", tokenHash: "hash", tokenPrefix: "hlr_abcd" })
      .returning(),
  );
  return one(
    await t.db
      .insert(reminders)
      .values({ sourceId: source.id, key: "k1", title: "Pay card", contentHash: "h" })
      .returning(),
  );
}

describe("schema constraints", () => {
  test("a key is unique per source", async () => {
    const r = await seedReminder();
    await expect(
      run(
        t.db
          .insert(reminders)
          .values({ sourceId: r.sourceId, key: "k1", title: "dup", contentHash: "h" }),
      ),
    ).rejects.toThrow();
  });

  test("a send time can be rescheduled once its earlier row is cancelled", async () => {
    const r = await seedReminder();
    const when = new Date("2026-12-12T09:00:00Z");
    const row = { reminderId: r.id, channel: "telegram", scheduledFor: when, nextAttemptAt: when };

    await t.db.insert(notifications).values({ ...row, status: "cancelled" });
    await t.db.insert(notifications).values(row);
    await expect(run(t.db.insert(notifications).values(row))).rejects.toThrow();
  });
});
