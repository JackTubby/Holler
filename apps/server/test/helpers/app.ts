import { createApp } from "../../src/app";
import { FakeChannel } from "../../src/channels/fake";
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

export interface TestAppOptions {
  timeZone?: string;
  channels?: FakeChannel[];
  tickSecret?: string;
  batchSize?: number;
}

export function testApp(t: TestDb, opts: TestAppOptions = {}) {
  const clock = testClock();
  const channels = opts.channels ?? [new FakeChannel()];
  const { app, tick, services } = createApp({
    config: {
      timeZone: opts.timeZone ?? "Europe/London",
      baseUrl: "https://holler.test",
      tickSecret: opts.tickSecret ?? null,
    },
    db: t.db,
    clock,
    channels,
    batchSize: opts.batchSize,
    log: () => {},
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

  return { app, tick, services, clock, call, channels, fake: channels[0] };
}
