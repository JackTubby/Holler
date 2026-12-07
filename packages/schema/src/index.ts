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
export const reminder = z.object({
  id: z.uuid(),
  source: z.string(),
  key: z.string(),
  title: z.string(),
  body: z.string().nullable(),
  link: z.string().nullable(),
  priority,
  dueAt: z.string().nullable(),
  /** True when `dueAt` was given as a date: it's local midnight and only the date matters. */
  dueAllDay: z.boolean(),
  status: reminderStatus,
  closedBy: closedBy.nullable(),
  snoozeUntil: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const upsertReminderResult = z.object({
  reminder,
  created: z.boolean(),
  /** False when the request matched what was already stored. */
  changed: z.boolean(),
});

export const resolveReminderResult = z.object({
  /** False when no reminder has this key. Resolving is still a success. */
  resolved: z.boolean(),
  reminder: reminder.nullable(),
});

export const reminderResult = z.object({ reminder });

export const listRemindersResult = z.object({
  reminders: z.array(reminder),
  nextCursor: z.string().nullable(),
});

export const errorCode = z.enum([
  "unauthorized",
  "forbidden",
  "invalid_request",
  "not_found",
  "reminder_closed",
  "snooze_in_past",
  "internal",
]);

export const apiError = z.object({
  error: z.object({
    code: errorCode,
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export type Reminder = z.infer<typeof reminder>;
export type UpsertReminderResult = z.infer<typeof upsertReminderResult>;
export type ResolveReminderResult = z.infer<typeof resolveReminderResult>;
export type ListRemindersResult = z.infer<typeof listRemindersResult>;
export type ApiErrorCode = z.infer<typeof errorCode>;
export type ApiError = z.infer<typeof apiError>;
