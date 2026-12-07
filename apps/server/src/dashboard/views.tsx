/** @jsxImportSource hono/jsx */
import type { ReminderStatus } from "@holler/schema";
import { raw } from "hono/html";
import type { Child, FC } from "hono/jsx";
import type { DeliveryAttemptRow, NotificationRow, ReminderRow } from "../db/schema";
import { formatDate } from "../domain/time";
import type { ReminderListItem } from "./queries";

/** Date formatting bound to the owner's timezone and locale. */
export interface Fmt {
  date: (d: Date, withTime?: boolean) => string;
  relative: (d: Date) => string;
  timeZone: string;
}

export function makeFmt(timeZone: string, locale: string, now: () => Date): Fmt {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["day", 86_400_000],
    ["hour", 3_600_000],
    ["minute", 60_000],
  ];
  return {
    timeZone,
    date: (d, withTime = true) => formatDate(d, { timeZone, locale, withTime, withYear: true }),
    relative: (d) => {
      const diff = d.getTime() - now().getTime();
      for (const [unit, ms] of units) {
        if (Math.abs(diff) >= ms || unit === "minute")
          return rtf.format(Math.round(diff / ms), unit);
      }
      return "";
    },
  };
}

const CSS = `
:root { --bg:#fafaf9; --fg:#1c1917; --muted:#78716c; --line:#e7e5e4; --card:#fff; --accent:#4f46e5;
  --ok:#15803d; --warn:#b45309; --bad:#b91c1c; color-scheme: light dark; }
@media (prefers-color-scheme: dark) { :root { --bg:#0c0a09; --fg:#f5f5f4; --muted:#a8a29e; --line:#292524;
  --card:#1c1917; --accent:#818cf8; --ok:#4ade80; --warn:#fbbf24; --bad:#f87171; } }
* { box-sizing: border-box; }
body { margin:0; font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; background:var(--bg); color:var(--fg); }
a { color: var(--accent); text-decoration: none; } a:hover { text-decoration: underline; }
header { display:flex; align-items:center; gap:1.5rem; padding:.75rem 1.5rem; border-bottom:1px solid var(--line); flex-wrap: wrap; }
header .brand { font-weight:700; font-size:1.1rem; color:var(--fg); }
nav { display:flex; gap:.25rem; flex-wrap: wrap; }
nav a { padding:.3rem .7rem; border-radius:999px; color:var(--muted); }
nav a.on { background:var(--accent); color:#fff; }
nav a .n { opacity:.75; margin-left:.3rem; font-size:.85em; }
header form { margin-left:auto; }
main { max-width: 980px; margin: 0 auto; padding: 1.5rem; }
.card { background:var(--card); border:1px solid var(--line); border-radius:10px; }
table { width:100%; border-collapse: collapse; }
th, td { text-align:left; padding:.6rem .8rem; border-bottom:1px solid var(--line); vertical-align: top; }
th { font-size:.8rem; text-transform:uppercase; letter-spacing:.04em; color:var(--muted); font-weight:600; }
tr:last-child td { border-bottom:0; }
.muted { color:var(--muted); } .small { font-size:.85rem; }
.badge { display:inline-block; padding:.05rem .5rem; border-radius:999px; font-size:.8rem; border:1px solid currentColor; }
.s-open { color:var(--accent); } .s-snoozed, .s-pending, .s-sending { color:var(--warn); }
.s-done, .s-sent { color:var(--ok); } .s-failed { color:var(--bad); } .s-cancelled { color:var(--muted); }
.high { color:var(--bad); font-weight:700; }
button, .btn { font:inherit; padding:.35rem .8rem; border-radius:8px; border:1px solid var(--line); background:var(--card); color:var(--fg); cursor:pointer; }
button.primary { background:var(--accent); border-color:var(--accent); color:#fff; }
.actions { display:flex; gap:.5rem; flex-wrap:wrap; align-items:center; }
.actions form { display:inline-flex; gap:.4rem; align-items:center; }
input, select { font:inherit; padding:.3rem .5rem; border-radius:8px; border:1px solid var(--line); background:var(--bg); color:var(--fg); }
.flash { padding:.6rem 1rem; border-radius:8px; margin-bottom:1rem; border:1px solid var(--line); background:var(--card); }
.flash.error { border-color: var(--bad); color: var(--bad); }
.filters { display:flex; gap:.5rem; align-items:center; margin-bottom:1rem; flex-wrap: wrap; }
dl { display:grid; grid-template-columns: max-content 1fr; gap:.4rem 1.2rem; margin:0; padding:1rem 1.2rem; }
dt { color:var(--muted); } dd { margin:0; word-break: break-word; }
pre { margin:0; white-space: pre-wrap; font-size:.85rem; }
h1 { font-size:1.4rem; margin:.2rem 0 1rem; } h2 { font-size:1.05rem; margin:1.8rem 0 .6rem; }
.empty { padding:2.5rem; text-align:center; color:var(--muted); }
.login { max-width: 340px; margin: 12vh auto; padding: 1.5rem; }
.login form { display:grid; gap:.8rem; }
`;

export type Tab = ReminderStatus | "failed" | "all";
export type Counts = Record<ReminderStatus | "failed", number>;

const TABS: { tab: Tab; label: string }[] = [
  { tab: "open", label: "Open" },
  { tab: "snoozed", label: "Snoozed" },
  { tab: "done", label: "Done" },
  { tab: "failed", label: "Failed sends" },
  { tab: "all", label: "All" },
];

export const Layout: FC<{ title: string; tab?: Tab; counts?: Counts; children?: Child }> = ({
  title,
  tab,
  counts,
  children,
}) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <meta name="robots" content="noindex" />
      <title>{title} · Holler</title>
      <style>{raw(CSS)}</style>
    </head>
    <body>
      {counts && (
        <header>
          <a class="brand" href="/dashboard">
            📣 Holler
          </a>
          <nav>
            {TABS.map((t) => (
              <a class={t.tab === tab ? "on" : ""} href={`/dashboard?tab=${t.tab}`}>
                {t.label}
                {t.tab !== "all" && <span class="n">{counts[t.tab]}</span>}
              </a>
            ))}
          </nav>
          <form method="post" action="/dashboard/logout">
            <button type="submit">Sign out</button>
          </form>
        </header>
      )}
      <main>{children}</main>
    </body>
  </html>
);

export const LoginPage: FC<{ error?: boolean; next: string }> = ({ error, next }) => (
  <Layout title="Sign in">
    <div class="card login">
      <h1>📣 Holler</h1>
      {error && <div class="flash error">That password isn't right.</div>}
      <form method="post" action="/dashboard/login">
        <input type="hidden" name="next" value={next} />
        <label>
          Password
          <br />
          <input
            type="password"
            name="password"
            autocomplete="current-password"
            required
            autofocus
            style="width:100%"
          />
        </label>
        <button class="primary" type="submit">
          Sign in
        </button>
      </form>
    </div>
  </Layout>
);

const Status: FC<{ status: string }> = ({ status }) => (
  <span class={`badge s-${status}`}>{status}</span>
);

const FLASH: Record<string, { text: string; error?: boolean }> = {
  done: { text: "Marked done." },
  snoozed: { text: "Snoozed." },
  retried: { text: "Send queued again." },
  closed: { text: "That reminder is done, so it can't be snoozed.", error: true },
  past: { text: "Pick a snooze time in the future.", error: true },
  invalid: { text: "That didn't look right; nothing changed.", error: true },
};

export const Flash: FC<{ code?: string }> = ({ code }) => {
  const f = code ? FLASH[code] : undefined;
  return f ? <div class={`flash${f.error ? " error" : ""}`}>{f.text}</div> : null;
};

export const ListPage: FC<{
  items: ReminderListItem[];
  tab: Tab;
  source?: string;
  sources: string[];
  counts: Counts;
  nextCursor: string | null;
  fmt: Fmt;
}> = ({ items, tab, source, sources, counts, nextCursor, fmt }) => {
  const label = TABS.find((t) => t.tab === tab)?.label ?? "Reminders";
  const more = new URLSearchParams({
    tab,
    ...(source ? { source } : {}),
    ...(nextCursor ? { cursor: nextCursor } : {}),
  });
  return (
    <Layout title={label} tab={tab} counts={counts}>
      <form class="filters" method="get" action="/dashboard">
        <input type="hidden" name="tab" value={tab} />
        <label class="muted small" for="source">
          Source
        </label>
        <select id="source" name="source">
          <option value="">All sources</option>
          {sources.map((s) => (
            <option value={s} selected={s === source}>
              {s}
            </option>
          ))}
        </select>
        <button type="submit">Filter</button>
        <span class="muted small" style="margin-left:auto">
          Times in {fmt.timeZone}
        </span>
      </form>
      <div class="card">
        {items.length === 0 ? (
          <div class="empty">Nothing here.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Reminder</th>
                <th>Due</th>
                <th>Next send</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {items.map(({ reminder: r, source: src, nextSendAt, failedSends }) => (
                <tr>
                  <td>
                    {r.priority === "high" && <span class="high">‼ </span>}
                    <a href={`/dashboard/reminders/${r.id}`}>{r.title}</a>
                    <div class="muted small">
                      {src} · {r.key}
                    </div>
                  </td>
                  <td class="small">
                    {r.dueAt ? fmt.date(r.dueAt, !r.dueAllDay) : <span class="muted">—</span>}
                  </td>
                  <td class="small">
                    {nextSendAt ? (
                      <span title={fmt.date(nextSendAt)}>{fmt.relative(nextSendAt)}</span>
                    ) : (
                      <span class="muted">—</span>
                    )}
                  </td>
                  <td>
                    <Status status={r.status} />
                    {failedSends > 0 && (
                      <div class="small s-failed">
                        {failedSends} failed send{failedSends > 1 ? "s" : ""}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {nextCursor && (
        <p>
          <a href={`/dashboard?${more}`}>Older →</a>
        </p>
      )}
    </Layout>
  );
};

const Actions: FC<{ r: ReminderRow }> = ({ r }) => {
  if (r.status === "done") return null;
  const base = `/dashboard/reminders/${r.id}`;
  return (
    <div class="actions">
      <form method="post" action={`${base}/done`}>
        <button class="primary" type="submit">
          ✅ Mark done
        </button>
      </form>
      {(["1h", "1d", "1w"] as const).map((d) => (
        <form method="post" action={`${base}/snooze`}>
          <input type="hidden" name="for" value={d} />
          <button type="submit">💤 {d}</button>
        </form>
      ))}
      <form method="post" action={`${base}/snooze`}>
        <input type="datetime-local" name="until" required aria-label="Snooze until" />
        <button type="submit">Snooze until</button>
      </form>
    </div>
  );
};

export const DetailPage: FC<{
  reminder: ReminderRow;
  source: string;
  sends: NotificationRow[];
  attempts: DeliveryAttemptRow[];
  counts: Counts;
  flash?: string;
  fmt: Fmt;
}> = ({ reminder: r, source, sends, attempts, counts, flash, fmt }) => (
  <Layout title={r.title} counts={counts}>
    <p class="small">
      <a href="/dashboard">← All reminders</a>
    </p>
    <Flash code={flash} />
    <h1>
      {r.priority === "high" && <span class="high">‼ </span>}
      {r.title} <Status status={r.status} />
    </h1>
    <Actions r={r} />
    <h2>Details</h2>
    <div class="card">
      <dl>
        <dt>Source</dt>
        <dd>{source}</dd>
        <dt>Key</dt>
        <dd>
          <code>{r.key}</code>
        </dd>
        {r.body && (
          <>
            <dt>Body</dt>
            <dd>{r.body}</dd>
          </>
        )}
        <dt>Due</dt>
        <dd>{r.dueAt ? fmt.date(r.dueAt, !r.dueAllDay) : "—"}</dd>
        {r.link && (
          <>
            <dt>Link</dt>
            <dd>
              <a href={r.link} rel="noopener noreferrer" target="_blank">
                {r.link}
              </a>
            </dd>
          </>
        )}
        {r.snoozeUntil && (
          <>
            <dt>Snoozed until</dt>
            <dd>{fmt.date(r.snoozeUntil)}</dd>
          </>
        )}
        {r.closedBy && (
          <>
            <dt>Closed by</dt>
            <dd>{r.closedBy === "user" ? "you" : `the ${source} app`}</dd>
          </>
        )}
        <dt>Created</dt>
        <dd>{fmt.date(r.createdAt)}</dd>
        <dt>Updated</dt>
        <dd>{fmt.date(r.updatedAt)}</dd>
        {Object.keys(r.metadata).length > 0 && (
          <>
            <dt>Metadata</dt>
            <dd>
              <pre>{JSON.stringify(r.metadata, null, 2)}</pre>
            </dd>
          </>
        )}
      </dl>
    </div>

    <h2>Sends</h2>
    <div class="card">
      {sends.length === 0 ? (
        <div class="empty">No sends scheduled.</div>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Scheduled</th>
              <th>Channel</th>
              <th>Status</th>
              <th>Attempts</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {sends.map((n) => (
              <tr>
                <td class="small">{fmt.date(n.scheduledFor)}</td>
                <td>{n.channel}</td>
                <td>
                  <Status status={n.status} />
                  {n.lastError && <div class="small s-failed">{n.lastError}</div>}
                  {n.status === "pending" && n.attempts > 0 && (
                    <div class="small muted">retry {fmt.relative(n.nextAttemptAt)}</div>
                  )}
                </td>
                <td>{n.attempts}</td>
                <td>
                  {n.status === "failed" && (
                    <form method="post" action={`/dashboard/sends/${n.id}/retry`}>
                      <button type="submit">Retry</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>

    {attempts.length > 0 && (
      <>
        <h2>Delivery log</h2>
        <div class="card">
          <table>
            <tbody>
              {attempts.map((a) => (
                <tr>
                  <td class="small">{fmt.date(a.attemptedAt)}</td>
                  <td>{a.channel}</td>
                  <td>
                    {a.ok ? (
                      <span class="s-sent">delivered</span>
                    ) : (
                      <span class="s-failed">{a.error}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>
    )}
  </Layout>
);

export const NotFoundPage: FC<{ counts?: Counts }> = ({ counts }) => (
  <Layout title="Not found" counts={counts}>
    <div class="card empty">
      That reminder doesn't exist. <a href="/dashboard">Back to all reminders</a>
    </div>
  </Layout>
);
