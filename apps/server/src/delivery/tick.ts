/**
 * One scheduler pass: claim due sends, deliver them, record the outcome.
 *
 * Delivery is at-least-once. A claim is a lease: rows move to `sending` with
 * `lease_until` set, inside one `UPDATE … SKIP LOCKED` statement, so ticks
 * that overlap (two processes, or a slow cron) never claim the same row. If a
 * worker dies mid-send the lease runs out and another tick retries it, which can
 * repeat a message that already went out. That is the trade for never losing one.
 */
import { and, asc, eq, inArray, lte, or, sql } from "drizzle-orm";
import type { Channel, OutgoingMessage, SendResult } from "../channels/types";
import type { Db } from "../db/client";
import {
  deliveryAttempts,
  type NotificationRow,
  notifications,
  reminders,
  sources,
} from "../db/schema";
import { decideDelivery } from "../domain/reminder";
import type { Clock } from "../domain/time";
import { retryDelayMs } from "./backoff";

export interface TickDeps {
  db: Db;
  channels: Channel[];
  clock: Clock;
  timeZone: string;
  baseUrl: string | null;
  /** Rows claimed per pass. */
  batchSize?: number;
  /** How long a claim is held before another worker may take it over. */
  leaseMs?: number;
  log?: (event: string, fields: Record<string, unknown>) => void;
}

export interface TickResult {
  claimed: number;
  sent: number;
  retrying: number;
  failed: number;
  cancelled: number;
}

const DEFAULT_BATCH = 20;
const DEFAULT_LEASE_MS = 2 * 60_000;

type Outcome = keyof Omit<TickResult, "claimed">;

export async function runTick(deps: TickDeps): Promise<TickResult> {
  const { db, clock, batchSize = DEFAULT_BATCH, leaseMs = DEFAULT_LEASE_MS } = deps;
  const now = clock();
  const claimed = await claim(db, now, batchSize, leaseMs);
  const result: TickResult = {
    claimed: claimed.length,
    sent: 0,
    retrying: 0,
    failed: 0,
    cancelled: 0,
  };
  const outcomes = await Promise.all(claimed.map((n) => deliver(deps, n)));
  for (const o of outcomes) result[o]++;
  return result;
}

/** Atomically takes up to `limit` due rows: pending and due, or sending with an expired lease. */
async function claim(db: Db, now: Date, limit: number, leaseMs: number) {
  const due = db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      or(
        and(eq(notifications.status, "pending"), lte(notifications.nextAttemptAt, now)),
        and(eq(notifications.status, "sending"), lte(notifications.leaseUntil, now)),
      ),
    )
    .orderBy(asc(notifications.nextAttemptAt))
    .limit(limit)
    .for("update", { skipLocked: true });

  return db
    .update(notifications)
    .set({
      status: "sending",
      leaseUntil: new Date(now.getTime() + leaseMs),
      attempts: sql`${notifications.attempts} + 1`,
      updatedAt: now,
    })
    .where(inArray(notifications.id, due))
    .returning();
}

async function deliver(deps: TickDeps, n: NotificationRow): Promise<Outcome> {
  const { db, clock, log = defaultLog } = deps;
  const [row] = await db
    .select({ reminder: reminders, source: sources.name })
    .from(reminders)
    .innerJoin(sources, eq(sources.id, reminders.sourceId))
    .where(eq(reminders.id, n.reminderId));
  if (!row) return finish(deps, n, { status: "cancelled" });

  const { reminder } = row;
  const decision = decideDelivery(reminder, n.scheduledFor);
  if (decision === "cancel") return finish(deps, n, { status: "cancelled" });
  if (decision === "send-and-reopen") {
    await db
      .update(reminders)
      .set({ status: "open", snoozeUntil: null, updatedAt: clock() })
      .where(and(eq(reminders.id, reminder.id), eq(reminders.status, "snoozed")));
  }

  const channel = deps.channels.find((c) => c.name === n.channel);
  const message: OutgoingMessage = {
    notificationId: n.id,
    attempt: n.attempts,
    scheduledFor: n.scheduledFor,
    reminder: {
      id: reminder.id,
      source: row.source,
      key: reminder.key,
      title: reminder.title,
      body: reminder.body,
      link: reminder.link,
      priority: reminder.priority,
      dueAt: reminder.dueAt,
      dueAllDay: reminder.dueAllDay,
    },
    dashboardUrl: deps.baseUrl ? `${deps.baseUrl}/dashboard/reminders/${reminder.id}` : null,
    timeZone: deps.timeZone,
  };

  let result: SendResult;
  if (!channel) {
    result = { ok: false, error: `channel "${n.channel}" is not configured`, retryable: false };
  } else {
    try {
      result = await channel.send(message);
    } catch (err) {
      result = {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        retryable: true,
      };
    }
  }

  const attemptedAt = clock();
  await db.insert(deliveryAttempts).values({
    notificationId: n.id,
    channel: n.channel,
    ok: result.ok,
    error: result.ok ? null : result.error,
    externalId: result.ok ? (result.externalId ?? null) : null,
    attemptedAt,
  });

  if (result.ok) {
    log("delivery.sent", { notification: n.id, channel: n.channel, attempt: n.attempts });
    return finish(deps, n, { status: "sent" });
  }
  const delay = result.retryable ? retryDelayMs(n.attempts) : null;
  log("delivery.failed", {
    notification: n.id,
    channel: n.channel,
    attempt: n.attempts,
    error: result.error,
    retryInMs: delay,
  });
  if (delay === null) return finish(deps, n, { status: "failed", error: result.error });
  return finish(deps, n, {
    status: "pending",
    error: result.error,
    nextAttemptAt: new Date(attemptedAt.getTime() + delay),
  });
}

type Finish =
  | { status: "sent" | "cancelled" }
  | { status: "failed"; error: string }
  | { status: "pending"; error: string; nextAttemptAt: Date };

/**
 * Records the outcome, fenced on the claim: if this worker's lease expired and
 * another tick re-claimed the row (bumping `attempts`), the update is skipped.
 */
async function finish(deps: TickDeps, n: NotificationRow, f: Finish): Promise<Outcome> {
  await deps.db
    .update(notifications)
    .set({
      status: f.status,
      leaseUntil: null,
      lastError: "error" in f ? f.error : null,
      ...("nextAttemptAt" in f ? { nextAttemptAt: f.nextAttemptAt } : {}),
      updatedAt: deps.clock(),
    })
    .where(
      and(
        eq(notifications.id, n.id),
        eq(notifications.status, "sending"),
        eq(notifications.attempts, n.attempts),
      ),
    );
  return f.status === "pending" ? "retrying" : f.status;
}

function defaultLog(event: string, fields: Record<string, unknown>) {
  console.log(JSON.stringify({ event, ...fields }));
}
