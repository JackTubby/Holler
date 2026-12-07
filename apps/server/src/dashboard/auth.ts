/**
 * Dashboard sessions: one owner, one password. A successful login sets an
 * HMAC-signed, httpOnly cookie holding the session's expiry. Signing with a key
 * derived from the password means changing it signs every session out.
 */
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { safeEqual } from "../auth/tokens";
import type { Clock } from "../domain/time";

export const SESSION_COOKIE = "holler_session";
const SESSION_DAYS = 30;
const FAILED_LOGIN_DELAY_MS = 750;

export interface SessionOptions {
  password: string;
  secret: string;
  clock: Clock;
}

function isHttps(c: Context): boolean {
  return new URL(c.req.url).protocol === "https:" || c.req.header("x-forwarded-proto") === "https";
}

export function createSessions({ password, secret, clock }: SessionOptions) {
  return {
    /** Checks the password and starts a session. Failures are slowed down to blunt guessing. */
    async login(c: Context, given: string): Promise<boolean> {
      if (!safeEqual(given, password)) {
        await new Promise((r) => setTimeout(r, FAILED_LOGIN_DELAY_MS));
        return false;
      }
      const expires = new Date(clock().getTime() + SESSION_DAYS * 86_400_000);
      await setSignedCookie(c, SESSION_COOKIE, String(expires.getTime()), secret, {
        path: "/dashboard",
        httpOnly: true,
        sameSite: "Lax",
        secure: isHttps(c),
        expires,
      });
      return true;
    },

    logout(c: Context) {
      deleteCookie(c, SESSION_COOKIE, { path: "/dashboard" });
    },

    /** Redirects to the login page unless the request carries a valid, unexpired session. */
    require(): MiddlewareHandler {
      return async (c, next) => {
        const value = await getSignedCookie(c, secret, SESSION_COOKIE);
        const expires = Number(value);
        if (!value || !Number.isFinite(expires) || expires <= clock().getTime()) {
          const back = new URL(c.req.url);
          const next_ = c.req.method === "GET" ? `${back.pathname}${back.search}` : "/dashboard";
          return c.redirect(`/dashboard/login?next=${encodeURIComponent(next_)}`, 303);
        }
        await next();
      };
    },
  };
}

/** Only same-site paths, so the login page can't be used as an open redirect. */
export function safeNext(next: string | undefined): string {
  return next?.startsWith("/dashboard") && !next.startsWith("//") ? next : "/dashboard";
}
