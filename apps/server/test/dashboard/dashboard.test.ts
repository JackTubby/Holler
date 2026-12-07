import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createApp } from "../../src/app";
import { notifications } from "../../src/db/schema";
import { testClock } from "../helpers/app";
import { setupTestDb, type TestDb } from "../helpers/db";

const PASSWORD = "correct horse battery";
const ORIGIN = "http://localhost";

let t: TestDb;
let h: ReturnType<typeof createApp>;
let clock: ReturnType<typeof testClock>;
let sourceId: string;

beforeAll(async () => {
  t = await setupTestDb();
});
afterAll(() => t.close());

beforeEach(async () => {
  await t.reset();
  clock = testClock("2026-07-01T10:00:00Z");
  h = createApp({
    config: {
      timeZone: "Europe/London",
      locale: "en-GB",
      dashboard: { password: PASSWORD, sessionSecret: "s".repeat(32) },
    },
    db: t.db,
    clock,
    channels: [],
    log: () => {},
  });
  sourceId = (await h.services.sources.create("finance")).source.id;
});

async function addReminder(key: string, title = `Reminder ${key}`) {
  const { reminder } = await h.services.reminders.upsert(sourceId, {
    key,
    title,
    priority: "normal",
  });
  return reminder;
}

/** Sends a request as a browser would, with an optional session cookie and form body. */
async function browse(
  path: string,
  opts: { cookie?: string; form?: Record<string, string>; origin?: string | null } = {},
) {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.form) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    if (opts.origin !== null) headers.origin = opts.origin ?? ORIGIN;
  }
  const res = await h.app.request(`${ORIGIN}${path}`, {
    method: opts.form ? "POST" : "GET",
    headers,
    body: opts.form ? new URLSearchParams(opts.form).toString() : undefined,
    redirect: "manual",
  });
  return { status: res.status, location: res.headers.get("location"), html: await res.text(), res };
}

async function login(): Promise<string> {
  const res = await browse("/dashboard/login", {
    form: { password: PASSWORD, next: "/dashboard" },
  });
  expect(res.status).toBe(303);
  const cookie = res.res.headers.get("set-cookie") ?? "";
  return cookie.split(";")[0] ?? "";
}

describe("auth", () => {
  test("sends visitors without a session to the login page, remembering where they were", async () => {
    const res = await browse("/dashboard?tab=done");
    expect(res.status).toBe(303);
    expect(res.location).toBe("/dashboard/login?next=%2Fdashboard%3Ftab%3Ddone");
  });

  test("a correct password sets a hardened session cookie", async () => {
    const res = await browse("/dashboard/login", {
      form: { password: PASSWORD, next: "/dashboard?tab=done" },
    });
    expect(res.location).toBe("/dashboard?tab=done");
    const cookie = res.res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^holler_session=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\/dashboard/);
  });

  test("a wrong password is refused", async () => {
    const res = await browse("/dashboard/login", {
      form: { password: "nope", next: "/dashboard" },
    });
    expect(res.status).toBe(401);
    expect(res.html).toContain("isn&#39;t right");
    expect(res.res.headers.get("set-cookie")).toBeNull();
  });

  test("login never redirects off-site", async () => {
    const res = await browse("/dashboard/login", {
      form: { password: PASSWORD, next: "https://evil.example" },
    });
    expect(res.location).toBe("/dashboard");
    const res2 = await browse("/dashboard/login", {
      form: { password: PASSWORD, next: "//evil.example" },
    });
    expect(res2.location).toBe("/dashboard");
  });

  test("a tampered or expired session is rejected", async () => {
    const cookie = await login();
    expect((await browse("/dashboard", { cookie })).status).toBe(200);

    const [name, value] = cookie.split("=");
    const tampered = `${name}=${encodeURIComponent(`9999999999999.${decodeURIComponent(value ?? "").split(".")[1]}`)}`;
    expect((await browse("/dashboard", { cookie: tampered })).status).toBe(303);

    clock.advance(31 * 86_400_000);
    expect((await browse("/dashboard", { cookie })).status).toBe(303);
  });

  test("sign out clears the cookie", async () => {
    const cookie = await login();
    const res = await browse("/dashboard/logout", { cookie, form: {} });
    expect(res.location).toBe("/dashboard/login");
    expect(res.res.headers.get("set-cookie")).toMatch(/holler_session=;/);
  });

  test("form posts from another site are blocked", async () => {
    const cookie = await login();
    const r = await addReminder("k");
    const res = await browse(`/dashboard/reminders/${r.id}/done`, {
      cookie,
      form: {},
      origin: "https://evil.example",
    });
    expect(res.status).toBe(403);
    expect((await h.services.reminders.get({ id: r.id }))?.status).toBe("open");
  });
});

describe("list", () => {
  test("shows open reminders by default with tab counts, and escapes content", async () => {
    await addReminder("a", "<script>alert(1)</script>");
    const done = await addReminder("b", "Already handled");
    await h.services.reminders.close({ id: done.id }, "user");
    const cookie = await login();

    const res = await browse("/dashboard", { cookie });
    expect(res.status).toBe(200);
    expect(res.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(res.html).not.toContain("<script>alert(1)");
    // Stylesheet is emitted raw, not HTML-escaped.
    expect(res.html).toContain('"Segoe UI"');
    expect(res.html).not.toContain("Already handled");
    expect(res.html).toMatch(/Open<span class="n">1<\/span>/);
    expect(res.html).toMatch(/Done<span class="n">1<\/span>/);

    const doneTab = await browse("/dashboard?tab=done", { cookie });
    expect(doneTab.html).toContain("Already handled");
  });

  test("filters by source", async () => {
    await addReminder("mine", "From finance");
    const other = (await h.services.sources.create("prices")).source.id;
    await h.services.reminders.upsert(other, {
      key: "x",
      title: "From prices",
      priority: "normal",
    });
    const cookie = await login();

    const res = await browse("/dashboard?tab=all&source=prices", { cookie });
    expect(res.html).toContain("From prices");
    expect(res.html).not.toContain("From finance");
  });

  test("the failed tab lists reminders with failed sends", async () => {
    const r = await addReminder("f", "Has a failed send");
    await addReminder("ok", "All fine");
    await t.db.insert(notifications).values({
      reminderId: r.id,
      channel: "telegram",
      scheduledFor: clock(),
      nextAttemptAt: clock(),
      status: "failed",
      attempts: 5,
      lastError: "telegram sendMessage: 403 bot was blocked",
    });
    const cookie = await login();

    const res = await browse("/dashboard?tab=failed", { cookie });
    expect(res.html).toContain("Has a failed send");
    expect(res.html).not.toContain("All fine");
    expect(res.html).toContain("1 failed send");
  });
});

describe("reminder page and actions", () => {
  test("shows details, sends and the delivery log", async () => {
    const r = await addReminder("d", "Pay card");
    const cookie = await login();
    const res = await browse(`/dashboard/reminders/${r.id}`, { cookie });
    expect(res.status).toBe(200);
    expect(res.html).toContain("Pay card");
    expect(res.html).toContain("Mark done");
  });

  test("unknown or malformed ids are a 404", async () => {
    const cookie = await login();
    expect((await browse("/dashboard/reminders/not-a-uuid", { cookie })).status).toBe(404);
    expect(
      (await browse("/dashboard/reminders/00000000-0000-4000-8000-000000000000", { cookie }))
        .status,
    ).toBe(404);
  });

  test("Mark done closes it as the user", async () => {
    const r = await addReminder("d");
    const cookie = await login();
    const res = await browse(`/dashboard/reminders/${r.id}/done`, { cookie, form: {} });
    expect(res.location).toBe(`/dashboard/reminders/${r.id}?flash=done`);
    expect(await h.services.reminders.get({ id: r.id })).toMatchObject({
      status: "done",
      closedBy: "user",
    });
  });

  test("snooze presets and a custom time in the owner's timezone", async () => {
    const r = await addReminder("s");
    const cookie = await login();

    await browse(`/dashboard/reminders/${r.id}/snooze`, { cookie, form: { for: "1d" } });
    expect((await h.services.reminders.get({ id: r.id }))?.snoozeUntil?.toISOString()).toBe(
      "2026-07-02T10:00:00.000Z",
    );

    // 09:00 in London in July is 08:00 UTC.
    await browse(`/dashboard/reminders/${r.id}/snooze`, {
      cookie,
      form: { until: "2026-07-03T09:00" },
    });
    expect((await h.services.reminders.get({ id: r.id }))?.snoozeUntil?.toISOString()).toBe(
      "2026-07-03T08:00:00.000Z",
    );
  });

  test("bad snoozes say why and change nothing", async () => {
    const r = await addReminder("s");
    const cookie = await login();
    const past = await browse(`/dashboard/reminders/${r.id}/snooze`, {
      cookie,
      form: { until: "2020-01-01T09:00" },
    });
    expect(past.location).toEndWith("flash=past");
    const junk = await browse(`/dashboard/reminders/${r.id}/snooze`, {
      cookie,
      form: { for: "1y" },
    });
    expect(junk.location).toEndWith("flash=invalid");

    await h.services.reminders.close({ id: r.id }, "source");
    const closed = await browse(`/dashboard/reminders/${r.id}/snooze`, {
      cookie,
      form: { for: "1h" },
    });
    expect(closed.location).toEndWith("flash=closed");

    const page = await browse(closed.location ?? "", { cookie });
    expect(page.html).toContain("can&#39;t be snoozed");
  });

  test("Retry requeues a failed send with a fresh budget", async () => {
    const r = await addReminder("f");
    const [n] = await t.db
      .insert(notifications)
      .values({
        reminderId: r.id,
        channel: "telegram",
        scheduledFor: clock(),
        nextAttemptAt: clock(),
        status: "failed",
        attempts: 5,
        lastError: "down",
      })
      .returning();
    const cookie = await login();

    const res = await browse(`/dashboard/sends/${n?.id}/retry`, { cookie, form: {} });
    expect(res.location).toBe(`/dashboard/reminders/${r.id}?flash=retried`);
    const [after] = await t.db
      .select()
      .from(notifications)
      .where(eq(notifications.id, n?.id ?? ""));
    expect(after).toMatchObject({ status: "pending", attempts: 0, lastError: null });

    // Retrying again is a no-op that lands on the failed list.
    const again = await browse(`/dashboard/sends/${n?.id}/retry`, { cookie, form: {} });
    expect(again.location).toBe("/dashboard?tab=failed");
  });
});

describe("without a password", () => {
  test("the dashboard is off and / describes the API", async () => {
    const plain = createApp({ config: { timeZone: "UTC" }, db: t.db, log: () => {} });
    expect((await plain.app.request("/dashboard")).status).toBe(404);
    expect(await (await plain.app.request("/")).json()).toMatchObject({ docs: "/docs" });
  });
});
