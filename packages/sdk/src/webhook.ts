/**
 * Verifying requests from Holler's webhook channel. Uses WebCrypto, so it runs
 * on Node 18+, Bun, Deno and edge runtimes alike.
 */
import type { Priority } from "./types";

export interface WebhookPayload {
  type: "reminder.due";
  /** The notification id. The same across retries, so use it to de-duplicate. */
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
    priority: Priority;
    dueAt: string | null;
    dueAllDay: boolean;
  };
}

export class WebhookVerificationError extends Error {
  override name = "WebhookVerificationError";
}

type HeaderSource = Headers | Record<string, string | string[] | undefined>;

function header(headers: HeaderSource, name: string): string | undefined {
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
  const value = key ? headers[key] : undefined;
  return Array.isArray(value) ? value[0] : value;
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export interface VerifyWebhookOptions {
  /** The same WEBHOOK_SECRET the Holler server uses. */
  secret: string;
  /** The raw request body, exactly as received. Don't parse and re-serialise it first. */
  body: string;
  headers: HeaderSource;
  /** Reject requests signed longer ago than this, to stop replays. Default 300s. */
  toleranceSec?: number;
  now?: Date;
}

/**
 * Checks a webhook request's signature and age, then returns its payload.
 * Throws WebhookVerificationError if anything is off.
 *
 * ```ts
 * const payload = await verifyWebhook({ secret, body: await req.text(), headers: req.headers });
 * ```
 */
export async function verifyWebhook(opts: VerifyWebhookOptions): Promise<WebhookPayload> {
  const { secret, body, headers, toleranceSec = 300, now = new Date() } = opts;
  const timestamp = header(headers, "holler-timestamp");
  const signature = header(headers, "holler-signature");
  if (!timestamp || !signature) {
    throw new WebhookVerificationError("missing Holler-Timestamp or Holler-Signature header");
  }
  const ts = Number(timestamp);
  if (!Number.isInteger(ts)) throw new WebhookVerificationError("malformed Holler-Timestamp");
  if (Math.abs(now.getTime() / 1000 - ts) > toleranceSec) {
    throw new WebhookVerificationError("timestamp outside the allowed window");
  }
  const expected = `v1=${await hmacHex(secret, `${timestamp}.${body}`)}`;
  if (!constantTimeEqual(expected, signature)) {
    throw new WebhookVerificationError("signature does not match");
  }
  return JSON.parse(body) as WebhookPayload;
}
