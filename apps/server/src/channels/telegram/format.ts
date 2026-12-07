import type { Priority } from "@holler/schema";
import type { InlineButton } from "./api";

export interface RenderInput {
  reminder: {
    id: string;
    source: string;
    title: string;
    body: string | null;
    link: string | null;
    priority: Priority;
    dueAt: Date | null;
    dueAllDay: boolean;
  };
  dashboardUrl: string | null;
  timeZone: string;
  locale: string;
}

/** Final state shown on a message after the owner acts on it. */
export type Outcome = { kind: "done" } | { kind: "snoozed"; until: Date };

/** Escapes text for Telegram's HTML parse mode. */
export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function formatDate(at: Date, allDay: boolean, timeZone: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(allDay ? {} : { hour: "2-digit", minute: "2-digit" }),
  }).format(at);
}

/**
 * Telegram rejects URL buttons it can't open, such as localhost, and a bad
 * button fails the whole message. Only public http(s) URLs get a button.
 */
export function isButtonUrl(url: string | null): url is string {
  if (!url) return false;
  try {
    const u = new URL(url);
    return (
      (u.protocol === "https:" || u.protocol === "http:") &&
      u.hostname.includes(".") &&
      !/^(127\.|10\.|192\.168\.|0\.0\.0\.0)/.test(u.hostname)
    );
  } catch {
    return false;
  }
}

/** Telegram caps message text at 4096 characters; the body gets what the rest leaves. */
const MAX_BODY = 3500;

/** Escapes `raw`, cutting it (never mid-entity) so the result fits in `max` characters. */
export function escapeClipped(raw: string, max: number): string {
  let out = "";
  for (const ch of raw) {
    const piece = escapeHtml(ch);
    if (out.length + piece.length > max - 1) return `${out}…`;
    out += piece;
  }
  return out;
}

export function renderText({ reminder, timeZone, locale }: RenderInput, outcome?: Outcome): string {
  const marker = reminder.priority === "high" ? "‼️ " : "";
  const lines = [`${marker}<b>${escapeHtml(reminder.title)}</b>`];
  if (reminder.body) lines.push(escapeClipped(reminder.body, MAX_BODY));
  if (reminder.dueAt) {
    lines.push(
      `📅 Due ${escapeHtml(formatDate(reminder.dueAt, reminder.dueAllDay, timeZone, locale))}`,
    );
  }
  lines.push(`<i>${escapeHtml(reminder.source)}</i>`);
  if (outcome?.kind === "done") lines.push("", "✅ <b>Done</b>");
  if (outcome?.kind === "snoozed") {
    lines.push(
      "",
      `💤 Snoozed until ${escapeHtml(formatDate(outcome.until, false, timeZone, locale))}`,
    );
  }
  return lines.join("\n");
}

/** Callback data is capped at 64 bytes, so buttons carry the reminder id, never its key. */
export const callbackData = {
  done: (id: string) => `d:${id}`,
  snooze: (id: string) => `s:${id}`,
  parse(data: string | undefined): { action: "done" | "snooze"; id: string } | null {
    const m = data?.match(/^([ds]):([0-9a-f-]{36})$/);
    if (!m?.[2]) return null;
    return { action: m[1] === "d" ? "done" : "snooze", id: m[2] };
  },
};

export function renderButtons({ reminder, dashboardUrl }: RenderInput, outcome?: Outcome) {
  const rows: InlineButton[][] = [];
  if (!outcome) {
    rows.push([
      { text: "✅ Done", callback_data: callbackData.done(reminder.id) },
      { text: "💤 Snooze 1d", callback_data: callbackData.snooze(reminder.id) },
    ]);
  }
  const open = isButtonUrl(reminder.link) ? reminder.link : dashboardUrl;
  if (isButtonUrl(open)) rows.push([{ text: "Open ↗", url: open }]);
  return rows.length > 0 ? { inline_keyboard: rows } : undefined;
}
