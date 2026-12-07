import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as schema from "./schema";

export interface DbOptions {
  url: string;
  /** Set false behind a transaction-mode pooler (PgBouncer, Supavisor), which can't hold prepared statements. */
  prepare?: boolean;
  max?: number;
}

export function createDb({ url, prepare = true, max = 10 }: DbOptions) {
  const sql = postgres(url, { prepare, max, onnotice: () => {} });
  const db = drizzle(sql, { schema });
  return { db, sql, close: () => sql.end({ timeout: 5 }) };
}

export type Db = ReturnType<typeof createDb>["db"];

export const MIGRATIONS_DIR = fileURLToPath(new URL("../../drizzle", import.meta.url));

export async function runMigrations(db: Db): Promise<void> {
  await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
}
