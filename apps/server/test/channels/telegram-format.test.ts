import { describe, expect, test } from "bun:test";
import {
  callbackData,
  escapeClipped,
  escapeHtml,
  isButtonUrl,
  type RenderInput,
  renderButtons,
  renderText,
} from "../../src/channels/telegram/format";

const id = "0b8a4c6e-1234-4abc-9def-0123456789ab";
const input = (over: Partial<RenderInput["reminder"]> = {}): RenderInput => ({
  reminder: {
    id,
    source: "finance",
    title: "Pay <Barclaycard> & co",
    body: "Due 15 Dec · minimum £82",
    link: "https://example.app/payday",
    priority: "normal",
    dueAt: new Date("2026-12-15T00:00:00Z"),
    dueAllDay: true,
    ...over,
  },
  dashboardUrl: "https://holler.example.com/dashboard/reminders/x",
  timeZone: "Europe/London",
  locale: "en-GB",
});

describe("renderText", () => {
  test("escapes content and shows the due date in the configured zone", () => {
    expect(renderText(input())).toBe(
      [
        "<b>Pay &lt;Barclaycard&gt; &amp; co</b>",
        "Due 15 Dec · minimum £82",
        "📅 Due Tue 15 Dec",
        "<i>finance</i>",
      ].join("\n"),
    );
  });

  test("includes the time for a timed due date, and marks high priority", () => {
    const text = renderText(
      input({
        priority: "high",
        body: null,
        dueAt: new Date("2026-07-01T08:30:00Z"),
        dueAllDay: false,
      }),
    );
    expect(text.startsWith("‼️ <b>")).toBe(true);
    // The word joining date and time varies by ICU version ("at" on macOS, "," on Linux).
    expect(text).toMatch(/📅 Due Wed 1 Jul(,| at) 09:30/);
  });

  test("respects the locale", () => {
    expect(renderText({ ...input(), locale: "en-US" })).toContain("📅 Due Tue, Dec 15");
  });

  test("shows the outcome after an action", () => {
    expect(renderText(input(), { kind: "done" })).toEndWith("✅ <b>Done</b>");
    expect(
      renderText(input(), { kind: "snoozed", until: new Date("2026-12-11T12:00:00Z") }),
    ).toMatch(/💤 Snoozed until Fri 11 Dec(,| at) 12:00$/);
  });

  test("clips a long body without breaking an entity", () => {
    const clipped = escapeClipped("&".repeat(1000), 12);
    expect(clipped).toBe("&amp;&amp;…");
    expect(escapeHtml("<a>")).toBe("&lt;a&gt;");
  });
});

describe("renderButtons", () => {
  test("Done, Snooze and Open while active", () => {
    expect(renderButtons(input())).toEqual({
      inline_keyboard: [
        [
          { text: "✅ Done", callback_data: `d:${id}` },
          { text: "💤 Snooze 1d", callback_data: `s:${id}` },
        ],
        [{ text: "Open ↗", url: "https://example.app/payday" }],
      ],
    });
  });

  test("only Open after an action, falling back to the dashboard", () => {
    expect(renderButtons(input({ link: null }), { kind: "done" })).toEqual({
      inline_keyboard: [
        [{ text: "Open ↗", url: "https://holler.example.com/dashboard/reminders/x" }],
      ],
    });
  });

  test("callback data fits Telegram's 64-byte limit and round-trips", () => {
    const data = callbackData.snooze(id);
    expect(new TextEncoder().encode(data).length).toBeLessThanOrEqual(64);
    expect(callbackData.parse(data)).toEqual({ action: "snooze", id });
    expect(callbackData.parse("x:nope")).toBeNull();
  });
});

test.each([
  ["https://example.com/x", true],
  ["http://example.com", true],
  ["http://localhost:3000", false],
  ["http://127.0.0.1:3000", false],
  ["http://192.168.1.5", false],
  ["ftp://example.com", false],
  [null, false],
])("isButtonUrl(%p) → %p", (url, expected) => {
  expect(isButtonUrl(url)).toBe(expected);
});
