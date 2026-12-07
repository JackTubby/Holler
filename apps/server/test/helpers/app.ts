import { createApp } from "../../src/app";
import type { TestDb } from "./db";

/** A clock tests can move. */
export function testClock(start = "2026-12-10T12:00:00Z") {
  let now = new Date(start);
  const clock = () => new Date(now);
  return Object.assign(clock, {
    set: (iso: string) => {
      now = new Date(iso);
    },
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  });
}

export function testApp(t: TestDb, opts: { timeZone?: string; channels?: string[] } = {}) {
  const clock = testClock();
  const { app, services } = createApp({
    config: { timeZone: opts.timeZone ?? "Europe/London" },
    db: t.db,
    clock,
    channels: () => opts.channels ?? ["test"],
  });

  /** JSON request helper: `call("POST", "/v1/reminders", token, body)`. */
  async function call(method: string, path: string, token?: string, body?: unknown) {
    const headers: Record<string, string> = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await app.request(path, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    // biome-ignore lint/suspicious/noExplicitAny: test responses are asserted field by field
    const json: any = await res.json();
    return { status: res.status, json };
  }

  return { app, services, clock, call };
}
