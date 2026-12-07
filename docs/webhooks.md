# Webhook channel

With `WEBHOOK_URL` and `WEBHOOK_SECRET` set, Holler POSTs each notification to your URL as JSON. Use it to reach anything without a built-in channel: Discord, Slack, ntfy, Home Assistant, or your own code.

## Request

```http
POST /your/path HTTP/1.1
Content-Type: application/json
User-Agent: holler-webhook/1
Holler-Event-Id: 742fc012-c6fa-4757-a4aa-4ab13643717f
Holler-Timestamp: 1765530000
Holler-Signature: v1=5d1c…

{
  "type": "reminder.due",
  "id": "742fc012-c6fa-4757-a4aa-4ab13643717f",
  "attempt": 1,
  "scheduledFor": "2026-12-12T09:00:00.000Z",
  "dashboardUrl": "https://holler.example.com/dashboard/reminders/3c6e…",
  "reminder": {
    "id": "3c6e37b4-18f1-4059-abf4-d26088a92320",
    "source": "finance",
    "key": "payment:2026-12:barclaycard",
    "title": "Pay Barclaycard £250",
    "body": "Minimum £82",
    "link": "https://finance.example.com/payments/barclaycard",
    "priority": "high",
    "dueAt": "2026-12-15T00:00:00.000Z",
    "dueAllDay": true
  }
}
```

- `id` (also sent as `Holler-Event-Id`) identifies the notification and stays the same across retries. Use it to ignore duplicates: delivery is at-least-once.
- Answer with any 2xx. A 408, a 429, a 5xx or a network error is retried with backoff (1m, 5m, 30m, 2h); after five attempts the send is marked failed in the dashboard. Any other 4xx fails at once.
- Redirects aren't followed. Requests time out after 10 seconds.

## Verifying requests

`Holler-Signature` is `v1=` followed by the hex HMAC-SHA256 of `{Holler-Timestamp}.{raw body}`, keyed with `WEBHOOK_SECRET`. Check it against the **raw** body before parsing, compare in constant time, and reject timestamps more than a few minutes old to stop replays.

With the SDK:

```ts
import { verifyWebhook } from "holler-sdk";

const payload = await verifyWebhook({
  secret: process.env.HOLLER_WEBHOOK_SECRET!,
  body: await request.text(),
  headers: request.headers,
});
```

Without it (Node):

```ts
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(secret: string, rawBody: string, timestamp: string, signature: string): boolean {
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = `v1=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`;
  return (
    expected.length === signature.length &&
    timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
  );
}
```
