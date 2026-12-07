# holler-sdk

TypeScript client for [Holler](https://github.com/JackTubby/Holler), a self-hosted service your apps push reminders to. Holler decides when and how you hear about them (Telegram, webhook, dashboard).

- No dependencies. Runs on Node 18+, Bun, Deno and edge runtimes.
- Every call is idempotent and retried on network errors, 429 and 5xx.
- Includes `verifyWebhook()` for receiving Holler's signed webhooks.

## Install

```sh
npm install holler-sdk
```

## Use

```ts
import { Holler } from "holler-sdk";

const holler = new Holler({
  baseUrl: "https://holler.example.com",
  token: process.env.HOLLER_TOKEN!, // from `holler source:create <app-name>`
});

// Create or update. Send it as often as you like: identical sends change nothing.
await holler.upsert({
  key: "payment:2026-12:barclaycard",
  title: "Pay Barclaycard £250",
  body: "Minimum £82",
  dueAt: "2026-12-15", // a date, read in the server's timezone
  notifyAt: [new Date("2026-12-12T09:00:00Z"), "2026-12-15T08:00:00Z"],
  link: "https://finance.example.com/payments/barclaycard",
  priority: "high",
  metadata: { paymentId: "barclaycard" }, // returned as-is, never read by Holler
});

// The app has handled it (e.g. the user paid). Safe to repeat; fine for unknown keys.
await holler.resolve("payment:2026-12:barclaycard");

await holler.snooze("payment:2026-12:barclaycard", new Date(Date.now() + 86_400_000));
const reminder = await holler.get("payment:2026-12:barclaycard"); // or null
for await (const r of holler.listAll({ status: "open" })) console.log(r.title);
```

### Rules worth knowing

- **Keys** are 1–200 characters of `A-Z a-z 0-9 . _ : -`, unique per app. Put the period in recurring keys (`…:2026-12:…`) so each occurrence is its own reminder.
- **A done reminder stays done** when you upsert it again, unless its `dueAt` changes.
- **`notifyAt`** times in the past are skipped. If none are in the future, Holler notifies once, straight away.

### Errors

Failed calls throw `HollerError` with `status` (0 for network failures), `code` (`unauthorized`, `invalid_request`, `not_found`, `reminder_closed`, `snooze_in_past`, …) and `details`.

```ts
try {
  await holler.snooze(key, until);
} catch (err) {
  if (err instanceof HollerError && err.code === "reminder_closed") {
    // already done
  }
}
```

Options: `timeoutMs` (default 10000), `retries` (default 2), `fetch` (a custom fetch).

## Receiving webhooks

If Holler's webhook channel points at your code, verify each request before trusting it:

```ts
import { verifyWebhook } from "holler-sdk";

export async function POST(req: Request) {
  const payload = await verifyWebhook({
    secret: process.env.HOLLER_WEBHOOK_SECRET!,
    body: await req.text(), // the raw body, not re-serialised JSON
    headers: req.headers,
  });
  // payload.id is stable across retries: use it to ignore duplicates.
  console.log(payload.reminder.title);
  return new Response(null, { status: 204 });
}
```

It checks the HMAC-SHA256 signature and rejects requests more than 5 minutes old.

## License

MIT
