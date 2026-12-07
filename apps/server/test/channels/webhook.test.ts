import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import type { OutgoingMessage } from "../../src/channels/types";
import { WebhookChannel } from "../../src/channels/webhook";

const SECRET = "whsec-0123456789abcdef";
const NOW = new Date("2026-12-12T09:00:05Z");

const message: OutgoingMessage = {
  notificationId: "n-1",
  attempt: 2,
  scheduledFor: new Date("2026-12-12T09:00:00Z"),
  reminder: {
    id: "r-1",
    source: "finance",
    key: "card",
    title: "Pay card",
    body: null,
    link: null,
    priority: "high",
    dueAt: new Date("2026-12-15T00:00:00Z"),
    dueAllDay: true,
  },
  dashboardUrl: null,
  timeZone: "UTC",
};

function capture(status = 200) {
  const requests: Request[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    requests.push(new Request(url, init));
    return new Response(null, { status });
  };
  return { requests, fetchFn };
}

describe("WebhookChannel", () => {
  test("posts a signed JSON payload a receiver can verify", async () => {
    const { requests, fetchFn } = capture();
    const result = await new WebhookChannel(
      "https://hooks.example.com/in",
      SECRET,
      fetchFn,
      () => NOW,
    ).send(message);
    expect(result).toEqual({ ok: true });

    const req = requests[0];
    if (!req) throw new Error("no request sent");
    const body = await req.text();
    const ts = req.headers.get("holler-timestamp");
    expect(ts).toBe(String(NOW.getTime() / 1000));
    expect(req.headers.get("holler-event-id")).toBe("n-1");

    // What a receiver would do with the raw body and its copy of the secret:
    const expected = `v1=${createHmac("sha256", SECRET).update(`${ts}.${body}`).digest("hex")}`;
    expect(req.headers.get("holler-signature")).toBe(expected);

    expect(JSON.parse(body)).toEqual({
      type: "reminder.due",
      id: "n-1",
      attempt: 2,
      scheduledFor: "2026-12-12T09:00:00.000Z",
      dashboardUrl: null,
      reminder: { ...message.reminder, dueAt: "2026-12-15T00:00:00.000Z" },
    });
  });

  test.each([
    [500, true],
    [429, true],
    [408, true],
    [404, false],
    [401, false],
  ])("a %i response is retryable=%p", async (status, retryable) => {
    const { fetchFn } = capture(status);
    const result = await new WebhookChannel("https://x.example.com", SECRET, fetchFn).send(message);
    expect(result).toEqual({ ok: false, error: `webhook responded ${status}`, retryable });
  });

  test("a network error is retryable", async () => {
    const fetchFn = async () => {
      throw new TypeError("connection refused");
    };
    const result = await new WebhookChannel("https://x.example.com", SECRET, fetchFn).send(message);
    expect(result).toMatchObject({ ok: false, retryable: true });
  });
});
