import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { verifyWebhook, WebhookVerificationError } from "../src";

const secret = "whsec-0123456789abcdef";
const now = new Date("2026-12-12T09:00:00Z");
const ts = String(now.getTime() / 1000);
const body = JSON.stringify({ type: "reminder.due", id: "n1", reminder: { title: "Pay card" } });
const sign = (b: string, t = ts, s = secret) =>
  `v1=${createHmac("sha256", s).update(`${t}.${b}`).digest("hex")}`;

const headers = (over: Record<string, string> = {}) =>
  new Headers({ "holler-timestamp": ts, "holler-signature": sign(body), ...over });

describe("verifyWebhook", () => {
  test("returns the payload for a genuine request", async () => {
    const payload = await verifyWebhook({ secret, body, headers: headers(), now });
    expect(payload).toMatchObject({ type: "reminder.due", id: "n1" });
  });

  test("accepts Node-style header objects", async () => {
    const plain = { "Holler-Timestamp": ts, "Holler-Signature": [sign(body)] };
    await expect(verifyWebhook({ secret, body, headers: plain, now })).resolves.toBeDefined();
  });

  test.each([
    ["a tampered body", { body: body.replace("Pay", "Ignore") }],
    ["the wrong secret", { secret: "another-secret-123456" }],
    ["a stale timestamp", { now: new Date(now.getTime() + 301_000) }],
    ["missing headers", { headers: new Headers() }],
    ["a malformed timestamp", { headers: headers({ "holler-timestamp": "soon" }) }],
  ])("rejects %s", async (_, over) => {
    await expect(verifyWebhook({ secret, body, headers: headers(), now, ...over })).rejects.toThrow(
      WebhookVerificationError,
    );
  });
});
