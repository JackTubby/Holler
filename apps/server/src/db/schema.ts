import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => tstz("created_at").notNull().defaultNow();

export const reminderStatus = pgEnum("reminder_status", ["open", "snoozed", "done"]);
export const closedBy = pgEnum("closed_by", ["user", "source"]);
export const priority = pgEnum("priority", ["normal", "high"]);
export const notificationStatus = pgEnum("notification_status", [
  "pending",
  "sending",
  "sent",
  "failed",
  "cancelled",
]);

/** An app that pushes reminders. Authenticates with one API token, stored as a SHA-256 hash. */
export const sources = pgTable("sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  tokenHash: text("token_hash").notNull().unique(),
  /** First characters of the token, shown so the owner can tell tokens apart. */
  tokenPrefix: text("token_prefix").notNull(),
  createdAt: createdAt(),
  revokedAt: tstz("revoked_at"),
});

export const reminders = pgTable(
  "reminders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    link: text("link"),
    priority: priority("priority").notNull().default("normal"),
    dueAt: tstz("due_at"),
    dueAllDay: boolean("due_all_day").notNull().default(false),
    status: reminderStatus("status").notNull().default("open"),
    closedBy: closedBy("closed_by"),
    snoozeUntil: tstz("snooze_until"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    contentHash: text("content_hash").notNull(),
    createdAt: createdAt(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("reminders_source_key_uq").on(t.sourceId, t.key),
    index("reminders_status_idx").on(t.status, t.updatedAt),
  ],
);

/** One scheduled send of a reminder on one channel. */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reminderId: uuid("reminder_id")
      .notNull()
      .references(() => reminders.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    scheduledFor: tstz("scheduled_for").notNull(),
    status: notificationStatus("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: tstz("next_attempt_at").notNull(),
    /** While `sending`, the claim is held until this time; after it, another worker may retake it. */
    leaseUntil: tstz("lease_until"),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // A time can be scheduled again after being cancelled (e.g. snooze, then a later upsert).
    uniqueIndex("notifications_live_uq")
      .on(t.reminderId, t.scheduledFor, t.channel)
      .where(sql`${t.status} <> 'cancelled'`),
    index("notifications_due_idx").on(t.status, t.nextAttemptAt),
    index("notifications_reminder_idx").on(t.reminderId),
  ],
);

/** Every delivery attempt, successful or not. */
export const deliveryAttempts = pgTable(
  "delivery_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    notificationId: uuid("notification_id")
      .notNull()
      .references(() => notifications.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    ok: boolean("ok").notNull(),
    error: text("error"),
    /** The channel's id for the sent message (e.g. a Telegram message id). */
    externalId: text("external_id"),
    attemptedAt: tstz("attempted_at").notNull().defaultNow(),
  },
  (t) => [index("delivery_attempts_notification_idx").on(t.notificationId, t.attemptedAt)],
);

export type SourceRow = typeof sources.$inferSelect;
export type ReminderRow = typeof reminders.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;
export type DeliveryAttemptRow = typeof deliveryAttempts.$inferSelect;
