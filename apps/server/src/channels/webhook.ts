/**
 * Generic webhook channel: POSTs each notification as signed JSON to a URL you
 * choose. Use it to reach anything Holler has no adapter for (Discord, Slack,
 * ntfy, Home Assistant, your own code).
 *
 * Signature (verify it before trusting a request):
 *   Holler-Timestamp: <unix seconds>
 *   Holler-Signature: v1=<hex HMAC-SHA256 of `${timestamp}.${rawBody}` keyed by WEBHOOK_SECRET>
 * Reject requests whose timestamp is more than a few minutes old to stop replays.
 * `Holler-Event-Id` is the same across retries of one notification, for de-duplication.
 */
import { createHmac } from "node:crypto";
import type { Channel, OutgoingMessage, SendResult } from "./types";

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export const WEBHOOK_EVENT = "reminder.due";

export interface WebhookPayload {
  type: typeof WEBHOOK_EVENT;
  id: string;
  attempt: number;
  scheduledFor: string;
  dashboardUrl: string | null;
  reminder: {
    id: string;
    source: string;
    key: string;
    title: string;
    body: string | null;
    link: string | null;
    priority: "normal" | "high";
    dueAt: string | null;
    dueAllDay: boolean;
  };
}

export function sign(secret: string, timestamp: number, body: string): string {
  return `v1=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

export function toPayload(m: OutgoingMessage): WebhookPayload {
  return {
    type: WEBHOOK_EVENT,
    id: m.notificationId,
    attempt: m.attempt,
    scheduledFor: m.scheduledFor.toISOString(),
    dashboardUrl: m.dashboardUrl,
    reminder: { ...m.reminder, dueAt: m.reminder.dueAt?.toISOString() ?? null },
  };
}

export class WebhookChannel implements Channel {
  readonly name = "webhook";

  constructor(
    private readonly url: string,
    private readonly secret: string,
    private readonly fetchFn: FetchFn = fetch,
    private readonly now: () => Date = () => new Date(),
    private readonly timeoutMs = 10_000,
  ) {}

  async send(message: OutgoingMessage): Promise<SendResult> {
    const body = JSON.stringify(toPayload(message));
    const timestamp = Math.floor(this.now().getTime() / 1000);
    let res: Response;
    try {
      res = await this.fetchFn(this.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": "holler-webhook/1",
          "holler-event-id": message.notificationId,
          "holler-timestamp": String(timestamp),
          "holler-signature": sign(this.secret, timestamp, body),
        },
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: "manual",
      });
    } catch (err) {
      const reason = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      return { ok: false, error: `webhook request failed (${reason})`, retryable: true };
    }
    await res.body?.cancel();
    if (res.ok) return { ok: true };
    // Timeouts, rate limits and server errors may pass; other 4xx mean the receiver rejects it.
    const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
    return { ok: false, error: `webhook responded ${res.status}`, retryable };
  }
}
