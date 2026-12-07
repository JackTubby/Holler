import * as z from "zod";

/** Reminder keys appear in URLs, so they are restricted to a URL-safe set. */
export const KEY_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/;
export const MAX_NOTIFY_AT = 20;

export const reminderKey = z
  .string()
  .regex(KEY_PATTERN, "key must be 1-200 chars of A-Z a-z 0-9 . _ : -");

/** A calendar date (`2026-12-15`, read in the server's timezone) or an ISO datetime with offset. */
export const dueAt = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);

export const priority = z.enum(["normal", "high"]);

export const upsertReminderInput = z.object({
  key: reminderKey,
  title: z.string().trim().min(1).max(200),
  body: z.string().max(2000).optional(),
  dueAt: dueAt.optional(),
  notifyAt: z
    .array(z.iso.datetime({ offset: true }))
    .max(MAX_NOTIFY_AT)
    .optional(),
  link: z.url({ protocol: /^https?$/ }).optional(),
  priority: priority.default("normal"),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const snoozeInput = z.object({
  until: z.iso.datetime({ offset: true }),
});

export const reminderStatus = z.enum(["open", "snoozed", "done"]);
export const closedBy = z.enum(["user", "source"]);

export const listRemindersQuery = z.object({
  status: reminderStatus.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
});

export type UpsertReminderInput = z.input<typeof upsertReminderInput>;
export type ParsedUpsertReminderInput = z.output<typeof upsertReminderInput>;
export type SnoozeInput = z.input<typeof snoozeInput>;
export type ReminderStatus = z.infer<typeof reminderStatus>;
export type ClosedBy = z.infer<typeof closedBy>;
export type Priority = z.infer<typeof priority>;

/** A reminder as returned by the API. Dates are ISO strings in UTC. */
export interface Reminder {
  id: string;
  source: string;
  key: string;
  title: string;
  body: string | null;
  link: string | null;
  priority: Priority;
  dueAt: string | null;
  dueAllDay: boolean;
  status: ReminderStatus;
  closedBy: ClosedBy | null;
  snoozeUntil: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertReminderResult {
  reminder: Reminder;
  created: boolean;
  changed: boolean;
}

export interface ListRemindersResult {
  reminders: Reminder[];
  nextCursor: string | null;
}
