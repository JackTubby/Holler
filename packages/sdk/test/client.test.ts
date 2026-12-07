import { describe, expect, test } from "bun:test";
import { Holler, HollerError } from "../src";

interface Call {
  url: string;
  method: string;
  headers: Headers;
  body: unknown;
}

/** A fetch that records requests and replays scripted responses (or throws errors). */
function fakeFetch(...responses: Array<Response | Error>) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    calls.push({
      url,
      method: init.method ?? "GET",
      headers: new Headers(init.headers),
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    const next = responses.shift() ?? json(200, {});
    if (next instanceof Error) throw next;
    return next;
  };
  return { fetch, calls };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const reminder = { id: "r1", key: "k", title: "t" };
const client = (f: ReturnType<typeof fakeFetch>, retries = 2) =>
  new Holler({ baseUrl: "https://holler.test/", token: "hlr_x", fetch: f.fetch, retries });

describe("Holler client", () => {
  test("upsert sends the token, JSON body, and turns Dates into ISO strings", async () => {
    const f = fakeFetch(json(201, { reminder, created: true, changed: true }));
    const res = await client(f).upsert({
      key: "card:2026-12",
      title: "Pay card",
      dueAt: "2026-12-15",
      notifyAt: [new Date("2026-12-12T09:00:00Z"), "2026-12-15T08:00:00Z"],
    });
    expect(res.created).toBe(true);
    const [call] = f.calls;
    expect(call?.url).toBe("https://holler.test/v1/reminders");
    expect(call?.method).toBe("POST");
    expect(call?.headers.get("authorization")).toBe("Bearer hlr_x");
    expect(call?.body).toEqual({
      key: "card:2026-12",
      title: "Pay card",
      dueAt: "2026-12-15",
      notifyAt: ["2026-12-12T09:00:00.000Z", "2026-12-15T08:00:00Z"],
    });
  });

  test("keys are URL-encoded in paths", async () => {
    const f = fakeFetch(json(200, { resolved: true, reminder }));
    await client(f).resolve("a:b.c");
    expect(f.calls[0]?.url).toBe("https://holler.test/v1/reminders/a%3Ab.c/resolve");
  });

  test("snooze accepts a Date and returns the reminder", async () => {
    const f = fakeFetch(json(200, { reminder: { ...reminder, status: "snoozed" } }));
    const r = await client(f).snooze("k", new Date("2026-12-13T09:00:00Z"));
    expect(r.status).toBe("snoozed");
    expect(f.calls[0]?.body).toEqual({ until: "2026-12-13T09:00:00.000Z" });
  });

  test("get returns null for an unknown key", async () => {
    const f = fakeFetch(
      json(404, { error: { code: "not_found", message: "No reminder has this key" } }),
    );
    expect(await client(f).get("nope")).toBeNull();
  });

  test("list builds the query string; listAll follows cursors", async () => {
    const f = fakeFetch(
      json(200, { reminders: [{ ...reminder, key: "a" }], nextCursor: "c1" }),
      json(200, { reminders: [{ ...reminder, key: "b" }], nextCursor: null }),
    );
    const keys: string[] = [];
    for await (const r of client(f).listAll({ status: "open", limit: 1 })) keys.push(r.key);
    expect(keys).toEqual(["a", "b"]);
    expect(f.calls.map((c) => c.url)).toEqual([
      "https://holler.test/v1/reminders?status=open&limit=1",
      "https://holler.test/v1/reminders?status=open&limit=1&cursor=c1",
    ]);
  });

  test("retries 5xx, 429 and network errors, then succeeds", async () => {
    const f = fakeFetch(
      json(503, {}),
      new TypeError("ECONNRESET"),
      json(200, { resolved: false, reminder: null }),
    );
    expect(await client(f).resolve("k")).toEqual({ resolved: false, reminder: null });
    expect(f.calls).toHaveLength(3);
  });

  test("does not retry client errors, and surfaces the API error", async () => {
    const f = fakeFetch(
      json(422, {
        error: { code: "invalid_request", message: "Request failed validation", details: { x: 1 } },
      }),
    );
    const err = await client(f)
      .upsert({ key: "bad key", title: "t" })
      .catch((e) => e);
    expect(err).toBeInstanceOf(HollerError);
    expect(err).toMatchObject({ status: 422, code: "invalid_request", details: { x: 1 } });
    expect(f.calls).toHaveLength(1);
  });

  test("gives up after the retry budget with the last error", async () => {
    const f = fakeFetch(new TypeError("down"), new TypeError("down"));
    const err = await client(f, 1)
      .resolve("k")
      .catch((e) => e);
    expect(err).toMatchObject({ status: 0, code: "network_error" });
    expect(f.calls).toHaveLength(2);
  });

  test("requires a base URL and token", () => {
    expect(() => new Holler({ baseUrl: "", token: "t" })).toThrow(TypeError);
    expect(() => new Holler({ baseUrl: "https://x", token: "" })).toThrow(TypeError);
  });
});
