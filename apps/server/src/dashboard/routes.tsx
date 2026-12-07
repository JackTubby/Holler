/** @jsxImportSource hono/jsx */
import { reminderStatus } from "@holler/schema";
import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { DomainError } from "../domain/reminder";
import { type Clock, parseLocalDateTime } from "../domain/time";
import type { ReminderService } from "../services/reminders";
import { InvalidCursorError } from "../services/reminders";
import { createSessions, safeNext } from "./auth";
import type { DashboardQueries } from "./queries";
import { DetailPage, ListPage, LoginPage, makeFmt, NotFoundPage, type Tab } from "./views";

export interface DashboardDeps {
  password: string;
  sessionSecret: string;
  queries: DashboardQueries;
  reminders: ReminderService;
  clock: Clock;
  timeZone: string;
  locale: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SNOOZE_FOR: Record<string, number> = { "1h": 3_600_000, "1d": 86_400_000, "1w": 604_800_000 };
const TABS = new Set<Tab>(["open", "snoozed", "done", "failed", "all"]);

export function dashboardRoutes(deps: DashboardDeps) {
  const { queries, reminders, clock } = deps;
  const sessions = createSessions({ password: deps.password, secret: deps.sessionSecret, clock });
  const fmt = makeFmt(deps.timeZone, deps.locale, clock);
  const app = new Hono().basePath("/dashboard");

  // Form posts must come from this site. SameSite=Lax cookies already block most
  // cross-site posts; checking Origin closes the rest.
  app.use(csrf());
  app.use("*", async (c, next) => {
    await next();
    c.header("x-frame-options", "DENY");
    c.header("referrer-policy", "same-origin");
    c.header("cache-control", "no-store");
  });

  app.get("/login", (c) => c.html(<LoginPage next={safeNext(c.req.query("next"))} />));
  app.post("/login", async (c) => {
    const form = await c.req.parseBody();
    const next = safeNext(typeof form.next === "string" ? form.next : undefined);
    const ok = await sessions.login(c, typeof form.password === "string" ? form.password : "");
    if (!ok) return c.html(<LoginPage error next={next} />, 401);
    return c.redirect(next, 303);
  });
  app.post("/logout", (c) => {
    sessions.logout(c);
    return c.redirect("/dashboard/login", 303);
  });

  app.use("*", sessions.require());

  app.get("/", async (c) => {
    const q = c.req.query();
    const tab: Tab = TABS.has(q.tab as Tab) ? (q.tab as Tab) : "open";
    const status = reminderStatus.safeParse(tab);
    const source = q.source || undefined;
    try {
      const [page, counts, sources] = await Promise.all([
        queries.list({
          status: status.success ? status.data : undefined,
          failed: tab === "failed",
          source,
          cursor: q.cursor || undefined,
        }),
        queries.counts(),
        queries.sourceNames(),
      ]);
      return c.html(
        <ListPage
          items={page.items}
          nextCursor={page.nextCursor}
          tab={tab}
          source={source}
          sources={sources}
          counts={counts}
          fmt={fmt}
        />,
      );
    } catch (err) {
      if (err instanceof InvalidCursorError) return c.redirect(`/dashboard?tab=${tab}`, 303);
      throw err;
    }
  });

  app.get("/reminders/:id", async (c) => {
    const id = c.req.param("id");
    const [detail, counts] = await Promise.all([
      UUID.test(id) ? queries.detail(id) : null,
      queries.counts(),
    ]);
    if (!detail) return c.html(<NotFoundPage counts={counts} />, 404);
    return c.html(
      <DetailPage {...detail} counts={counts} flash={c.req.query("flash")} fmt={fmt} />,
    );
  });

  const back = (id: string, flash: string) => `/dashboard/reminders/${id}?flash=${flash}`;

  app.post("/reminders/:id/done", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.html(<NotFoundPage />, 404);
    const row = await reminders.close({ id }, "user");
    if (!row) return c.html(<NotFoundPage />, 404);
    return c.redirect(back(id, "done"), 303);
  });

  app.post("/reminders/:id/snooze", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.html(<NotFoundPage />, 404);
    const form = await c.req.parseBody();
    const forMs = typeof form.for === "string" ? SNOOZE_FOR[form.for] : undefined;
    const until = forMs
      ? new Date(clock().getTime() + forMs)
      : typeof form.until === "string"
        ? parseLocalDateTime(form.until, deps.timeZone)
        : null;
    if (!until) return c.redirect(back(id, "invalid"), 303);
    try {
      const row = await reminders.snooze({ id }, until);
      if (!row) return c.html(<NotFoundPage />, 404);
      return c.redirect(back(id, "snoozed"), 303);
    } catch (err) {
      if (err instanceof DomainError) {
        return c.redirect(back(id, err.code === "reminder_closed" ? "closed" : "past"), 303);
      }
      throw err;
    }
  });

  app.post("/sends/:id/retry", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.html(<NotFoundPage />, 404);
    const reminderId = await queries.retrySend(id, clock());
    if (!reminderId) return c.redirect("/dashboard?tab=failed", 303);
    return c.redirect(back(reminderId, "retried"), 303);
  });

  return app;
}
