import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { FakeChannel } from "../../src/channels/fake";
import { parseDuration, TEST_SOURCE, testSend } from "../../src/commands/test-send";
import { reminders, sources } from "../../src/db/schema";
import { testClock } from "../helpers/app";
import { setupTestDb, type TestDb } from "../helpers/db";

let t: TestDb;
beforeAll(async () => {
  t = await setupTestDb();
});
beforeEach(() => t.reset());
afterAll(() => t.close());

/** testSend wired to a fake clock: "sleeping" just moves time on. */
function run(channels: FakeChannel[], inMs = 0) {
  const clock = testClock();
  return testSend({
    db: t.db,
    channels,
    timeZone: "Europe/London",
    locale: "en-GB",
    baseUrl: null,
    inMs,
    clock,
    sleep: async (ms) => clock.advance(ms),
  });
}

describe("holler test", () => {
  test("sends a real reminder on every channel and reports each", async () => {
    const telegram = new FakeChannel("telegram");
    const webhook = new FakeChannel("webhook");
    const result = await run([telegram, webhook]);

    expect(result.outcomes.sort((a, b) => a.channel.localeCompare(b.channel))).toEqual([
      { channel: "telegram", status: "sent", error: null },
      { channel: "webhook", status: "sent", error: null },
    ]);
    expect(telegram.sent[0]?.reminder).toMatchObject({
      source: TEST_SOURCE,
      title: expect.stringMatching(/^🧪 Holler test/),
    });

    // It's an ordinary reminder under the built-in source, so buttons work on it.
    const [row] = await t.db.select().from(reminders);
    expect(row?.id).toBe(result.reminderId);
    expect((await t.db.select().from(sources)).map((s) => s.name)).toEqual([TEST_SOURCE]);
  });

  test("--in waits until the send is due", async () => {
    const telegram = new FakeChannel("telegram");
    const result = await run([telegram], 2 * 60_000);
    expect(result.outcomes[0]?.status).toBe("sent");
    expect(telegram.sent[0]?.scheduledFor).toEqual(result.sendAt);
  });

  test("reports a failing channel's error without waiting for every retry", async () => {
    const telegram = new FakeChannel("telegram").willReturn({
      ok: false,
      error: "telegram sendMessage: 400 Bad Request: chat not found",
      retryable: false,
    });
    const flaky = new FakeChannel("webhook").willReturn({
      ok: false,
      error: "webhook responded 503",
      retryable: true,
    });
    const result = await run([telegram, flaky]);
    const byChannel = Object.fromEntries(result.outcomes.map((o) => [o.channel, o]));
    expect(byChannel.telegram).toMatchObject({
      status: "failed",
      error: expect.stringContaining("chat not found"),
    });
    expect(byChannel.webhook).toMatchObject({ status: "retrying", error: "webhook responded 503" });
  });

  test("reuses the built-in source on later runs", async () => {
    await run([new FakeChannel("telegram")]);
    await run([new FakeChannel("telegram")]);
    expect(await t.db.select().from(sources)).toHaveLength(1);
    expect(await t.db.select().from(reminders)).toHaveLength(2);
  });

  test("refuses to run with no channels", async () => {
    await expect(run([])).rejects.toThrow(/no channels/);
  });
});

test.each([
  ["30s", 30_000],
  ["2m", 120_000],
  ["1h", 3_600_000],
  ["2", null],
  ["soon", null],
])("parseDuration(%p) → %p", (input, expected) => {
  expect(parseDuration(input)).toBe(expected);
});
