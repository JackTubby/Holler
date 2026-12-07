import { and, asc, eq, isNull } from "drizzle-orm";
import { generateToken, hashToken } from "../auth/tokens";
import type { Db } from "../db/client";
import { type SourceRow, sources } from "../db/schema";

export const SOURCE_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

export class SourceError extends Error {
  override name = "SourceError";
}

export function createSourceService(db: Db) {
  async function byName(name: string): Promise<SourceRow> {
    const row = await db.query.sources.findFirst({ where: eq(sources.name, name) });
    if (!row) throw new SourceError(`no source named "${name}"`);
    return row;
  }

  return {
    /** Creates a source and returns its token. The token is shown once and never stored. */
    async create(name: string): Promise<{ source: SourceRow; token: string }> {
      if (!SOURCE_NAME.test(name)) {
        throw new SourceError("source names are lowercase letters, digits and dashes (max 63)");
      }
      const { token, hash, prefix } = generateToken();
      const [source] = await db
        .insert(sources)
        .values({ name, tokenHash: hash, tokenPrefix: prefix })
        .onConflictDoNothing({ target: sources.name })
        .returning();
      if (!source) throw new SourceError(`a source named "${name}" already exists`);
      return { source, token };
    },

    /**
     * The source called `name`, created if missing. Its token is never shown, so
     * it suits Holler's own reminders (e.g. `holler test`) rather than an app.
     */
    async ensure(name: string): Promise<SourceRow> {
      const existing = await db.query.sources.findFirst({ where: eq(sources.name, name) });
      if (existing) return existing;
      const { hash, prefix } = generateToken();
      await db
        .insert(sources)
        .values({ name, tokenHash: hash, tokenPrefix: prefix })
        .onConflictDoNothing({ target: sources.name });
      return byName(name);
    },

    list(): Promise<SourceRow[]> {
      return db.query.sources.findMany({ orderBy: asc(sources.name) });
    },

    /** Issues a new token and invalidates the old one immediately. */
    async rotate(name: string): Promise<{ source: SourceRow; token: string }> {
      const existing = await byName(name);
      const { token, hash, prefix } = generateToken();
      const [source] = await db
        .update(sources)
        .set({ tokenHash: hash, tokenPrefix: prefix, revokedAt: null })
        .where(eq(sources.id, existing.id))
        .returning();
      return { source: source ?? existing, token };
    },

    async revoke(name: string): Promise<void> {
      const existing = await byName(name);
      await db.update(sources).set({ revokedAt: new Date() }).where(eq(sources.id, existing.id));
    },

    /** The active source a token belongs to, or null. */
    async authenticate(token: string): Promise<SourceRow | null> {
      const row = await db.query.sources.findFirst({
        where: and(eq(sources.tokenHash, hashToken(token)), isNull(sources.revokedAt)),
      });
      return row ?? null;
    },
  };
}

export type SourceService = ReturnType<typeof createSourceService>;
