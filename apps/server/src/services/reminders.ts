import type { ClosedBy, ParsedUpsertReminderInput, ReminderStatus } from "@holler/schema";
import { and, desc, eq, inArray, ne, type SQL, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { notifications, type ReminderRow, reminders, sources } from "../db/schema";
import { contentHash } from "../domain/content-hash";
import {
  planClose,
  planSnooze,
  planUpsert,
  type ReminderState,
  type Schedule,
  type ScheduleChange,
} from "../domain/reminder";
import { type Clock, parseDueAt, uniqueSorted } from "../domain/time";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** A reminder is found either by its id or by its source and key. */
export type Locator = { id: string } | { sourceId: string; key: string };

export interface ReminderServiceDeps {
  db: Db;
  clock: Clock;
  timeZone: string;
  /** Names of the channels each send goes out on. */
  channels: () => string[];
}

function where(loc: Locator): SQL | undefined {
  return "id" in loc
    ? eq(reminders.id, loc.id)
    : and(eq(reminders.sourceId, loc.sourceId), eq(reminders.key, loc.key));
}

const toState = (r: ReminderRow): ReminderState => ({
  status: r.status,
  closedBy: r.closedBy,
  snoozeUntil: r.snoozeUntil,
  dueAt: r.dueAt,
  contentHash: r.contentHash,
});

export interface ListOptions {
  sourceId?: string;
  status?: ReminderStatus;
  limit: number;
  cursor?: string;
}

export class InvalidCursorError extends Error {
  override name = "InvalidCursorError";
}

export const encodeCursor = (r: Pick<ReminderRow, "updatedAt" | "id">) =>
  Buffer.from(`${r.updatedAt.toISOString()}|${r.id}`).toString("base64url");

export function decodeCursor(cursor: string): { updatedAt: Date; id: string } {
  const [ts, id] = Buffer.from(cursor, "base64url").toString().split("|");
  const updatedAt = new Date(ts ?? "");
  if (!id || Number.isNaN(updatedAt.getTime())) throw new InvalidCursorError("invalid cursor");
  return { updatedAt, id };
}

export function createReminderService({ db, clock, timeZone, channels }: ReminderServiceDeps) {
  async function lock(tx: Tx, loc: Locator): Promise<ReminderRow | undefined> {
    const [row] = await tx.select().from(reminders).where(where(loc)).for("update");
    return row;
  }

  async function loadSchedule(tx: Tx, reminderId: string): Promise<Schedule> {
    const rows = await tx
      .select({ at: notifications.scheduledFor, status: notifications.status })
      .from(notifications)
      .where(and(eq(notifications.reminderId, reminderId), ne(notifications.status, "cancelled")));
    return {
      pending: uniqueSorted(rows.filter((r) => r.status === "pending").map((r) => r.at)),
      settled: uniqueSorted(rows.filter((r) => r.status !== "pending").map((r) => r.at)),
    };
  }

  async function applySchedule(tx: Tx, reminderId: string, change: ScheduleChange, now: Date) {
    if (change.cancel.length > 0) {
      await tx
        .update(notifications)
        .set({ status: "cancelled", updatedAt: now })
        .where(
          and(
            eq(notifications.reminderId, reminderId),
            eq(notifications.status, "pending"),
            inArray(notifications.scheduledFor, change.cancel),
          ),
        );
    }
    const names = channels();
    if (change.create.length > 0 && names.length > 0) {
      await tx
        .insert(notifications)
        .values(
          change.create.flatMap((at) =>
            names.map((channel) => ({
              reminderId,
              channel,
              scheduledFor: at,
              nextAttemptAt: at,
              createdAt: now,
              updatedAt: now,
            })),
          ),
        )
        .onConflictDoNothing();
    }
  }

  async function saveState(tx: Tx, row: ReminderRow, state: ReminderState, now: Date) {
    const [updated] = await tx
      .update(reminders)
      .set({
        status: state.status,
        closedBy: state.closedBy,
        snoozeUntil: state.snoozeUntil,
        updatedAt: now,
      })
      .where(eq(reminders.id, row.id))
      .returning();
    return updated ?? row;
  }

  return {
    /** Creates or updates the reminder `(sourceId, input.key)`. Safe to call repeatedly. */
    async upsert(sourceId: string, input: ParsedUpsertReminderInput) {
      const now = clock();
      const due = input.dueAt ? parseDueAt(input.dueAt, timeZone) : null;
      const content = {
        title: input.title,
        body: input.body ?? null,
        link: input.link ?? null,
        priority: input.priority,
        dueAt: due?.at ?? null,
        dueAllDay: due?.allDay ?? false,
        metadata: input.metadata ?? {},
      };
      const hash = contentHash({ ...content, dueAt: content.dueAt?.toISOString() ?? null });
      const notifyAt = (input.notifyAt ?? []).map((d) => new Date(d));
      const loc = { sourceId, key: input.key };

      return db.transaction(async (tx) => {
        let row = await lock(tx, loc);
        if (!row) {
          const plan = planUpsert({
            existing: null,
            dueAt: content.dueAt,
            contentHash: hash,
            notifyAt,
            now,
          });
          const [inserted] = await tx
            .insert(reminders)
            .values({
              ...content,
              ...plan.state,
              sourceId,
              key: input.key,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing({ target: [reminders.sourceId, reminders.key] })
            .returning();
          if (inserted) {
            await applySchedule(tx, inserted.id, plan.schedule, now);
            return { reminder: inserted, created: true, changed: true };
          }
          // Another request created it first; carry on as an update.
          row = await lock(tx, loc);
          if (!row) throw new Error("reminder vanished during upsert");
        }

        const plan = planUpsert({
          existing: { state: toState(row), schedule: await loadSchedule(tx, row.id) },
          dueAt: content.dueAt,
          contentHash: hash,
          notifyAt,
          now,
        });
        if (plan.changed) {
          const [updated] = await tx
            .update(reminders)
            .set({ ...content, ...plan.state, updatedAt: now })
            .where(eq(reminders.id, row.id))
            .returning();
          row = updated ?? row;
        }
        await applySchedule(tx, row.id, plan.schedule, now);
        return { reminder: row, created: false, changed: plan.changed };
      });
    },

    /** Marks a reminder done. Returns null if it doesn't exist. Safe to repeat. */
    async close(loc: Locator, by: ClosedBy) {
      const now = clock();
      return db.transaction(async (tx) => {
        const row = await lock(tx, loc);
        if (!row) return null;
        const plan = planClose(toState(row), await loadSchedule(tx, row.id), by);
        const saved = plan.changed ? await saveState(tx, row, plan.state, now) : row;
        await applySchedule(tx, row.id, plan.schedule, now);
        return saved;
      });
    },

    /** Snoozes until `until`. Returns null if it doesn't exist; throws DomainError if not allowed. */
    async snooze(loc: Locator, until: Date) {
      const now = clock();
      return db.transaction(async (tx) => {
        const row = await lock(tx, loc);
        if (!row) return null;
        const plan = planSnooze(toState(row), await loadSchedule(tx, row.id), until, now);
        const saved = plan.changed ? await saveState(tx, row, plan.state, now) : row;
        await applySchedule(tx, row.id, plan.schedule, now);
        return saved;
      });
    },

    /** A reminder with its source's name, for rendering. */
    async view(id: string): Promise<{ reminder: ReminderRow; source: string } | null> {
      const [row] = await db
        .select({ reminder: reminders, source: sources.name })
        .from(reminders)
        .innerJoin(sources, eq(sources.id, reminders.sourceId))
        .where(eq(reminders.id, id));
      return row ?? null;
    },

    async get(loc: Locator) {
      return (await db.select().from(reminders).where(where(loc)).limit(1))[0] ?? null;
    },

    /** Newest-updated first, with keyset pagination. */
    async list({ sourceId, status, limit, cursor }: ListOptions) {
      const after = cursor ? decodeCursor(cursor) : null;
      const rows = await db
        .select()
        .from(reminders)
        .where(
          and(
            sourceId ? eq(reminders.sourceId, sourceId) : undefined,
            status ? eq(reminders.status, status) : undefined,
            after
              ? sql`(${reminders.updatedAt}, ${reminders.id}) < (${after.updatedAt.toISOString()}::timestamptz, ${after.id}::uuid)`
              : undefined,
          ),
        )
        .orderBy(desc(reminders.updatedAt), desc(reminders.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return { rows: page, nextCursor: rows.length > limit && last ? encodeCursor(last) : null };
    },
  };
}

export type ReminderService = ReturnType<typeof createReminderService>;
