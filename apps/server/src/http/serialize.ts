import type { Reminder } from "@holler/schema";
import type { ReminderRow } from "../db/schema";

const iso = (d: Date | null) => d?.toISOString() ?? null;

export function toApiReminder(row: ReminderRow, sourceName: string): Reminder {
  return {
    id: row.id,
    source: sourceName,
    key: row.key,
    title: row.title,
    body: row.body,
    link: row.link,
    priority: row.priority,
    dueAt: iso(row.dueAt),
    dueAllDay: row.dueAllDay,
    status: row.status,
    closedBy: row.closedBy,
    snoozeUntil: iso(row.snoozeUntil),
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
