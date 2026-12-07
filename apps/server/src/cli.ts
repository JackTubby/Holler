/**
 * Holler admin CLI. Usage: `bun run holler <command>`.
 */
import { loadConfig } from "./config";
import { createDb, runMigrations } from "./db/client";
import { createSourceService, SourceError } from "./services/sources";

const USAGE = `usage: holler <command>

  migrate                apply database migrations
  source:create <name>   add an app that can push reminders; prints its token once
  source:list            list sources
  source:rotate <name>   issue a new token; the old one stops working immediately
  source:revoke <name>   disable a source's token`;

async function main(argv: string[]): Promise<number> {
  const [command, arg] = argv;
  if (!command || command === "help" || command === "--help") {
    console.log(USAGE);
    return command ? 0 : 1;
  }

  const config = loadConfig();
  const { db, close } = createDb({
    url: config.databaseUrl,
    prepare: config.databasePrepare,
    max: 1,
  });
  const sources = createSourceService(db);
  const needName = () => {
    if (!arg) throw new SourceError(`${command} needs a source name`);
    return arg;
  };

  try {
    switch (command) {
      case "migrate":
        await runMigrations(db);
        console.log("migrations applied");
        return 0;
      case "source:create": {
        const { source, token } = await sources.create(needName());
        console.log(
          `created source "${source.name}". Its token (shown once, store it safely):\n\n  ${token}\n`,
        );
        return 0;
      }
      case "source:rotate": {
        const { source, token } = await sources.rotate(needName());
        console.log(
          `new token for "${source.name}" (the old one no longer works):\n\n  ${token}\n`,
        );
        return 0;
      }
      case "source:revoke":
        await sources.revoke(needName());
        console.log(`revoked "${arg}"`);
        return 0;
      case "source:list": {
        const rows = await sources.list();
        if (rows.length === 0) console.log("no sources yet; add one with source:create <name>");
        for (const s of rows) {
          const state = s.revokedAt ? "revoked" : "active";
          console.log(`${s.name.padEnd(24)} ${s.tokenPrefix}…  ${state}`);
        }
        return 0;
      }
      default:
        console.error(`unknown command "${command}"\n\n${USAGE}`);
        return 1;
    }
  } catch (err) {
    if (err instanceof SourceError) {
      console.error(`error: ${err.message}`);
      return 1;
    }
    throw err;
  } finally {
    await close();
  }
}

process.exitCode = await main(process.argv.slice(2));
