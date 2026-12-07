/**
 * `holler test`: proves the whole pipeline works by sending a real reminder
 * through the scheduler and every enabled channel, then reporting what happened.
 *
 * The reminder is real (under the built-in `holler` source), so its Done and
 * Snooze buttons work like any other. While waiting, this command runs
 * scheduler passes itself, so it works whether or not the server is running;
 * a running server ticking at the same time is safe, as sends are claimed
 * atomically.
 */
import { eq } from "drizzle-orm";
import type { Channel } from "../channels/types";
import type { Db } from "../db/client";
import { notifications } from "../db/schema";
import { runTick } from "../delivery/tick";
import { type Clock, formatDate, systemClock } from "../domain/time";
import { createReminderService } from "../services/reminders";
import { createSourceService } from "../services/sources";

export const TEST_SOURCE = "holler";

export interface ChannelOutcome {
  channel: string;
  status: "sent" | "failed" | "retrying" | "pending";
  error: string | null;
}

export interface TestSendResult {
  reminderId: string;
  sendAt: Date;
  outcomes: ChannelOutcome[];
}

export interface TestSendDeps {
  db: Db;
  channels: Channel[];
  timeZone: string;
  locale: string;
  baseUrl: string | null;
  /** Delay before the send. 0 sends straight away. */
  inMs: number;
  clock?: Clock;
  /** How often to check on the send. */
  pollMs?: number;
  /** Give up waiting this long after the send is due. */
  waitMs?: number;
  /** Called once the reminder exists, before waiting. */
  onCreated?: (info: { reminderId: string; sendAt: Date }) => void;
  sleep?: (ms: number) => Promise<void>;
}

/** Parses `30s`, `2m` or `1h`. */
export function parseDuration(value: string): number | null {
  const m = /^(\d+)(s|m|h)$/.exec(value.trim());
  if (!m) return null;
  return Number(m[1]) * { s: 1_000, m: 60_000, h: 3_600_000 }[m[2] as "s" | "m" | "h"];
}

export async function testSend(deps: TestSendDeps): Promise<TestSendResult> {
  const {
    db,
    channels,
    clock = systemClock,
    pollMs = 1_000,
    waitMs = 30_000,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = deps;
  if (channels.length === 0) throw new Error("no channels are configured, so nothing can be sent");

  const source = await createSourceService(db).ensure(TEST_SOURCE);
  const reminders = createReminderService({
    db,
    clock,
    timeZone: deps.timeZone,
    channels: () => channels.map((c) => c.name),
  });

  const now = clock();
  const sendAt = new Date(now.getTime() + deps.inMs);
  const stamp = formatDate(now, { timeZone: deps.timeZone, locale: deps.locale });
  const { reminder } = await reminders.upsert(source.id, {
    key: `test:${now.getTime()}-${crypto.randomUUID().slice(0, 8)}`,
    title: `🧪 Holler test (${stamp})`,
    body: "If you can read this, Holler can reach you. Try the buttons.",
    notifyAt: deps.inMs > 0 ? [sendAt.toISOString()] : undefined,
    priority: "normal",
  });
  deps.onCreated?.({ reminderId: reminder.id, sendAt });

  const deadline = sendAt.getTime() + waitMs;
  let outcomes = await outcomesFor(db, reminder.id);
  while (outcomes.some((o) => o.status === "pending") && clock().getTime() < deadline) {
    if (clock() >= sendAt) {
      await runTick({
        db,
        clock,
        channels,
        timeZone: deps.timeZone,
        baseUrl: deps.baseUrl,
        log: () => {},
      });
    }
    outcomes = await outcomesFor(db, reminder.id);
    if (outcomes.some((o) => o.status === "pending")) await sleep(pollMs);
  }
  return { reminderId: reminder.id, sendAt, outcomes };
}

async function outcomesFor(db: Db, reminderId: string): Promise<ChannelOutcome[]> {
  const rows = await db
    .select()
    .from(notifications)
    .where(eq(notifications.reminderId, reminderId));
  return rows.map((n): ChannelOutcome => {
    if (n.status === "sent" || n.status === "failed") {
      return { channel: n.channel, status: n.status, error: n.lastError };
    }
    // Failed once and waiting to retry: that's already an answer worth reporting.
    if (n.status === "pending" && n.attempts > 0) {
      return { channel: n.channel, status: "retrying", error: n.lastError };
    }
    return { channel: n.channel, status: "pending", error: null };
  });
}
