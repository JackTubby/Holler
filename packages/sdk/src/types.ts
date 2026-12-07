/**
 * Wire types for the Holler API. Kept here (not imported) so the package has no
 * dependencies; a contract test checks they match the server's schemas.
 */

export type ReminderStatus = "open" | "snoozed" | "done";
export type Priority = "normal" | "high";
export type ClosedBy = "user" | "source";

/** A date (`"2026-12-15"`, read in the server's timezone), an ISO datetime with offset, or a Date. */
export type DueAt = string | Date;

export interface UpsertReminderInput {
  /**
   * Identifies the reminder within your app. Sending the same key again updates
   * it rather than creating a duplicate. 1–200 chars of `A-Z a-z 0-9 . _ : -`.
   * Tip: include the period for recurring obligations, e.g. `payday-2026-12:barclaycard`.
   */
  key: string;
  title: string;
  body?: string;
  dueAt?: DueAt;
  /** When to notify. Times in the past are skipped; with none in the future, Holler notifies once now. */
  notifyAt?: Array<string | Date>;
  /** http(s) URL opened by the "Open" button. */
  link?: string;
  priority?: Priority;
  /** Stored and returned as-is; Holler never reads it. */
  metadata?: Record<string, unknown>;
}

export interface Reminder {
  id: string;
  source: string;
  key: string;
  title: string;
  body: string | null;
  link: string | null;
  priority: Priority;
  dueAt: string | null;
  /** True when `dueAt` was given as a date: only the date matters. */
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
  /** False when the request matched what was already stored. */
  changed: boolean;
}

export interface ResolveReminderResult {
  /** False when no reminder had this key. Resolving still succeeds. */
  resolved: boolean;
  reminder: Reminder | null;
}

export interface ListRemindersOptions {
  status?: ReminderStatus;
  /** 1–200, default 50. */
  limit?: number;
  cursor?: string;
}

export interface ListRemindersResult {
  reminders: Reminder[];
  nextCursor: string | null;
}

export type ApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "invalid_request"
  | "not_found"
  | "reminder_closed"
  | "snooze_in_past"
  | "internal";

export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string; details?: unknown };
}
