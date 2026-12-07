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
  })
  .refine((env) => env.HOLLER_SCHEDULER !== "external" || env.TICK_SECRET, {
    message: "TICK_SECRET (16+ chars) is required when HOLLER_SCHEDULER=external",
    path: ["TICK_SECRET"],
  });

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
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = envSchema.safeParse(env);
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
  };
}
