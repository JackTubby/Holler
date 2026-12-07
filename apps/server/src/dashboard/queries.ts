/** Read models for the dashboard: every source, with delivery state alongside. */
import type { ReminderStatus } from "@holler/schema";
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import {
  type DeliveryAttemptRow,
  deliveryAttempts,
  type NotificationRow,
  notifications,
  type ReminderRow,
  reminders,
  sources,
} from "../db/schema";
import { decodeCursor, encodeCursor } from "../services/reminders";

export interface ReminderListItem {
  reminder: ReminderRow;
  source: string;
  nextSendAt: Date | null;
  failedSends: number;
}

export interface ListFilter {
  status?: ReminderStatus;
  source?: string;
  /** Only reminders with at least one send that failed for good. */
  failed?: boolean;
  cursor?: string;
  limit?: number;
}

export function createDashboardQueries(db: Db) {
  const nextSend = sql<Date | null>`(
    select min(n.next_attempt_at) from notifications n
    where n.reminder_id = ${reminders.id} and n.status = 'pending'
  )`.mapWith((v: string | null) => (v ? new Date(v) : null));
  const failedSends = sql<number>`(
    select count(*) from notifications n
    where n.reminder_id = ${reminders.id} and n.status = 'failed'
  )`.mapWith(Number);

  return {
    async list(
      filter: ListFilter,
    ): Promise<{ items: ReminderListItem[]; nextCursor: string | null }> {
      const limit = filter.limit ?? 50;
      const after = filter.cursor ? decodeCursor(filter.cursor) : null;
      const rows = await db
        .select({ reminder: reminders, source: sources.name, nextSendAt: nextSend, failedSends })
        .from(reminders)
        .innerJoin(sources, eq(sources.id, reminders.sourceId))
        .where(
          and(
            filter.status ? eq(reminders.status, filter.status) : undefined,
            filter.source ? eq(sources.name, filter.source) : undefined,
            filter.failed
              ? sql`exists (select 1 from notifications n where n.reminder_id = ${reminders.id} and n.status = 'failed')`
              : undefined,
            after
              ? sql`(${reminders.updatedAt}, ${reminders.id}) < (${after.updatedAt.toISOString()}::timestamptz, ${after.id}::uuid)`
              : undefined,
          ),
        )
        .orderBy(desc(reminders.updatedAt), desc(reminders.id))
        .limit(limit + 1);
      const items = rows.slice(0, limit);
      const last = items.at(-1);
      return {
        items,
        nextCursor: rows.length > limit && last ? encodeCursor(last.reminder) : null,
      };
    },

    /** Counts for the filter tabs. */
    async counts(): Promise<Record<ReminderStatus | "failed", number>> {
      const byStatus = await db
        .select({ status: reminders.status, n: count() })
        .from(reminders)
        .groupBy(reminders.status);
      const [failed] = await db
        .select({ n: sql<number>`count(distinct ${notifications.reminderId})`.mapWith(Number) })
        .from(notifications)
        .where(eq(notifications.status, "failed"));
      const out = { open: 0, snoozed: 0, done: 0, failed: failed?.n ?? 0 };
      for (const row of byStatus) out[row.status] = row.n;
      return out;
    },

    sourceNames: async () =>
      (await db.select({ name: sources.name }).from(sources).orderBy(asc(sources.name))).map(
        (s) => s.name,
      ),

    async detail(id: string): Promise<{
      reminder: ReminderRow;
      source: string;
      sends: NotificationRow[];
      attempts: DeliveryAttemptRow[];
    } | null> {
      const [row] = await db
        .select({ reminder: reminders, source: sources.name })
        .from(reminders)
        .innerJoin(sources, eq(sources.id, reminders.sourceId))
        .where(eq(reminders.id, id));
      if (!row) return null;
      const sends = await db
        .select()
        .from(notifications)
        .where(eq(notifications.reminderId, id))
        .orderBy(asc(notifications.scheduledFor), asc(notifications.channel));
      const attempts = await db
        .select({ attempt: deliveryAttempts })
        .from(deliveryAttempts)
        .innerJoin(notifications, eq(notifications.id, deliveryAttempts.notificationId))
        .where(eq(notifications.reminderId, id))
        .orderBy(desc(deliveryAttempts.attemptedAt))
        .limit(100);
      return { ...row, sends, attempts: attempts.map((a) => a.attempt) };
    },

    /**
     * Puts a send that failed for good back in the queue, with a fresh retry
     * budget. Returns its reminder's id, or null if there was nothing to retry.
     */
    async retrySend(notificationId: string, now: Date): Promise<string | null> {
      const updated = await db
        .update(notifications)
        .set({
          status: "pending",
          attempts: 0,
          nextAttemptAt: now,
          lastError: null,
          updatedAt: now,
        })
        .where(and(eq(notifications.id, notificationId), eq(notifications.status, "failed")))
        .returning({ reminderId: notifications.reminderId });
      return updated[0]?.reminderId ?? null;
    },
  };
}

export type DashboardQueries = ReturnType<typeof createDashboardQueries>;
