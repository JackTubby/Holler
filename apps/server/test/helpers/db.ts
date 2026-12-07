import postgres from "postgres";
import { createDb, runMigrations } from "../../src/db/client";

/**
 * Integration tests run against a real Postgres: `docker compose up -d db`.
 * They use their own database (default `holler_test`) so dev data is never touched.
 */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://holler:holler@localhost:5433/holler_test";

async function ensureDatabase(url: string) {
  const target = new URL(url);
  const name = target.pathname.slice(1);
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const sql = postgres(admin.toString(), { max: 1, onnotice: () => {} });
  try {
    const rows = await sql`select 1 from pg_database where datname = ${name}`;
    if (rows.length === 0) await sql.unsafe(`create database "${name.replaceAll('"', '""')}"`);
  } catch (err) {
    throw new Error(
      `Can't reach the test database at ${target.host}. Start it with \`docker compose up -d db\`.\n${err}`,
    );
  } finally {
    await sql.end();
  }
}

/** A freshly migrated, empty database. Call once per test file, then `reset()` between tests. */
export async function setupTestDb() {
  await ensureDatabase(TEST_DATABASE_URL);
  const handle = createDb({ url: TEST_DATABASE_URL, max: 10 });
  await handle.sql.unsafe(
    "drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;",
  );
  await runMigrations(handle.db);

  return {
    ...handle,
    async reset() {
      await handle.sql.unsafe(
        "truncate delivery_attempts, notifications, reminders, sources restart identity cascade",
      );
    },
  };
}

export type TestDb = Awaited<ReturnType<typeof setupTestDb>>;

/** First row of a `.returning()` result; fails the test if there is none. */
export function one<T>(rows: T[]): T {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row, got none");
  return row;
}

/** Drizzle queries are thenables, not Promises; wrap them for `expect(...).rejects`. */
export const run = (query: PromiseLike<unknown>) => Promise.resolve(query);
