import { createHash } from "node:crypto";
import * as z from "zod";
import { isValidTimeZone } from "./domain/time";

const bool = z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1");

/**
 * All configuration comes from the environment and is checked once at boot,
 * so a misconfigured deploy fails fast with a readable message.
 */
const envSchema = z
  .object({
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    /** Set to false behind a transaction-mode pooler (PgBouncer, Supavisor). */
    DATABASE_PREPARE: bool.default(true),
    /** Apply pending migrations at startup. */
    HOLLER_AUTO_MIGRATE: bool.default(true),
    PORT: z.coerce.number().int().positive().default(3000),
    /** IANA timezone used for date-only due dates and for display. */
    HOLLER_TIMEZONE: z
      .string()
      .default("UTC")
      .refine(isValidTimeZone, "HOLLER_TIMEZONE must be an IANA timezone, e.g. Europe/London"),
    /** Public URL of this server, used in links sent to channels. */
    HOLLER_BASE_URL: z.url().optional(),
    /** `internal` runs the scheduler loop in-process; `external` waits for POST /internal/tick. */
    HOLLER_SCHEDULER: z.enum(["internal", "external"]).default("internal"),
    HOLLER_TICK_INTERVAL_MS: z.coerce.number().int().min(1000).default(15_000),
    TICK_SECRET: z.string().min(16).optional(),
    /** BCP 47 locale for dates in messages, e.g. en-GB, en-US, de-DE. */
    HOLLER_LOCALE: z
      .string()
      .default("en-GB")
      .refine(isValidLocale, "HOLLER_LOCALE must be a BCP 47 locale, e.g. en-GB"),

    /** Telegram channel: enabled when both are set. */
    TELEGRAM_BOT_TOKEN: z.string().optional(),
    TELEGRAM_CHAT_ID: z
      .string()
      .regex(/^-?\d+$/, "must be a numeric chat id")
      .optional(),
    /**
     * How button presses reach Holler. `polling` needs no public URL (good behind
     * NAT); `webhook` suits serverless hosts; `none` sends without buttons working.
     */
    TELEGRAM_UPDATES: z.enum(["polling", "webhook", "none"]).default("polling"),
    TELEGRAM_WEBHOOK_SECRET: z
      .string()
      .regex(/^[A-Za-z0-9_-]{16,256}$/, "16-256 chars of A-Z a-z 0-9 _ -")
      .optional(),

    /** Web dashboard: enabled when a password is set. */
    DASHBOARD_PASSWORD: z.string().min(12, "use at least 12 characters").optional(),
    /** Key for signing session cookies. Defaults to one derived from the password. */
    SESSION_SECRET: z.string().min(32).optional(),

    /** Generic webhook channel: enabled when WEBHOOK_URL is set. */
    WEBHOOK_URL: z.url({ protocol: /^https?$/ }).optional(),
    WEBHOOK_SECRET: z.string().min(16).optional(),
  })
  .superRefine((env, ctx) => {
    const need = (when: boolean, path: string, message: string) => {
      if (when) ctx.addIssue({ code: "custom", path: [path], message });
    };
    need(
      env.HOLLER_SCHEDULER === "external" && !env.TICK_SECRET,
      "TICK_SECRET",
      "TICK_SECRET (16+ chars) is required when HOLLER_SCHEDULER=external",
    );
    need(
      Boolean(env.TELEGRAM_BOT_TOKEN) !== Boolean(env.TELEGRAM_CHAT_ID),
      "TELEGRAM_CHAT_ID",
      "set both TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID to enable Telegram",
    );
    need(
      Boolean(env.TELEGRAM_BOT_TOKEN) &&
        env.TELEGRAM_UPDATES === "webhook" &&
        !env.TELEGRAM_WEBHOOK_SECRET,
      "TELEGRAM_WEBHOOK_SECRET",
      "TELEGRAM_WEBHOOK_SECRET is required when TELEGRAM_UPDATES=webhook",
    );
    need(
      Boolean(env.TELEGRAM_BOT_TOKEN) && env.TELEGRAM_UPDATES === "webhook" && !env.HOLLER_BASE_URL,
      "HOLLER_BASE_URL",
      "HOLLER_BASE_URL is required when TELEGRAM_UPDATES=webhook",
    );
    need(
      Boolean(env.WEBHOOK_URL) && !env.WEBHOOK_SECRET,
      "WEBHOOK_SECRET",
      "WEBHOOK_SECRET (16+ chars) is required with WEBHOOK_URL, to sign requests",
    );
  });

function isValidLocale(locale: string): boolean {
  try {
    return Intl.DateTimeFormat.supportedLocalesOf([locale]).length > 0;
  } catch {
    return false;
  }
}

export interface Config {
  databaseUrl: string;
  databasePrepare: boolean;
  autoMigrate: boolean;
  port: number;
  timeZone: string;
  baseUrl: string | null;
  scheduler: "internal" | "external";
  tickIntervalMs: number;
  tickSecret: string | null;
  locale: string;
  telegram: {
    botToken: string;
    chatId: string;
    updates: "polling" | "webhook" | "none";
    webhookSecret: string | null;
  } | null;
  webhook: { url: string; secret: string } | null;
  dashboard: { password: string; sessionSecret: string } | null;
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // An empty value (`FOO=` in a .env file) means unset.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ""));
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join(".") || "env"}: ${i.message}`);
    throw new ConfigError(`Invalid configuration:\n${lines.join("\n")}`);
  }
  const e = parsed.data;
  return {
    databaseUrl: e.DATABASE_URL,
    databasePrepare: e.DATABASE_PREPARE,
    autoMigrate: e.HOLLER_AUTO_MIGRATE,
    port: e.PORT,
    timeZone: e.HOLLER_TIMEZONE,
    baseUrl: e.HOLLER_BASE_URL?.replace(/\/$/, "") ?? null,
    scheduler: e.HOLLER_SCHEDULER,
    tickIntervalMs: e.HOLLER_TICK_INTERVAL_MS,
    tickSecret: e.TICK_SECRET ?? null,
    locale: e.HOLLER_LOCALE,
    telegram:
      e.TELEGRAM_BOT_TOKEN && e.TELEGRAM_CHAT_ID
        ? {
            botToken: e.TELEGRAM_BOT_TOKEN,
            chatId: e.TELEGRAM_CHAT_ID,
            updates: e.TELEGRAM_UPDATES,
            webhookSecret: e.TELEGRAM_WEBHOOK_SECRET ?? null,
          }
        : null,
    webhook:
      e.WEBHOOK_URL && e.WEBHOOK_SECRET ? { url: e.WEBHOOK_URL, secret: e.WEBHOOK_SECRET } : null,
    dashboard: e.DASHBOARD_PASSWORD
      ? {
          password: e.DASHBOARD_PASSWORD,
          // Derived by default, so changing the password also signs every session out.
          sessionSecret:
            e.SESSION_SECRET ??
            createHash("sha256").update(`holler-session:${e.DASHBOARD_PASSWORD}`).digest("hex"),
        }
      : null,
  };
}
