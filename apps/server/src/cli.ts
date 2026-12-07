/**
 * Holler admin CLI. Usage: `bun run holler <command>`.
 *   migrate   apply database migrations
 */
import { createDb, runMigrations } from "./db/client";

async function main(argv: string[]) {
  const [command] = argv;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const { db, close } = createDb({
    url,
    prepare: process.env.DATABASE_PREPARE !== "false",
    max: 1,
  });
  try {
    switch (command) {
      case "migrate":
        await runMigrations(db);
        console.log("migrations applied");
        break;
      default:
        console.error("usage: holler <migrate>");
        process.exitCode = 1;
    }
  } finally {
    await close();
  }
}

await main(process.argv.slice(2));
