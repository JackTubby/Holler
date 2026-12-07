import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** Prefix so secret scanners (and people) can recognise a Holler token. */
export const TOKEN_PREFIX = "hlr_";

/**
 * A new source token: 32 random bytes. Only its SHA-256 hash is stored; a slow
 * hash like bcrypt adds nothing for a random, high-entropy secret.
 */
export function generateToken(): { token: string; hash: string; prefix: string } {
  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token), prefix: token.slice(0, TOKEN_PREFIX.length + 6) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Constant-time string comparison for shared secrets. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** Reads `Authorization: Bearer <token>`. */
export function bearerToken(header: string | undefined): string | null {
  const m = header?.match(/^Bearer\s+(\S+)$/i);
  return m?.[1] ?? null;
}
