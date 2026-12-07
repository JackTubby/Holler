/**
 * Example: a personal finance app's daily job, pushing reminders to Holler.
 *
 * The pattern: every run, push every reminder that *should* exist, and resolve
 * the ones that are handled. Upserts are idempotent, so there's no "did I
 * already send this?" bookkeeping in the app; Holler works that out.
 *
 *   HOLLER_URL=http://localhost:3000 HOLLER_TOKEN=hlr_… bun daily-job.ts
 */
import { Holler } from "holler-sdk";

// Stand-ins for what the app would read from its own database.
interface Payment {
  id: string;
  payee: string;
  amountGbp: number;
  dueDate: string; // YYYY-MM-DD
  paid: boolean;
}

const payments: Payment[] = [
  { id: "barclaycard", payee: "Barclaycard", amountGbp: 250, dueDate: "2026-12-15", paid: false },
  { id: "council-tax", payee: "Council tax", amountGbp: 142, dueDate: "2026-12-01", paid: true },
];
const lastBankSync = new Date("2026-11-30T08:00:00Z");

const holler = new Holler({
  baseUrl: process.env.HOLLER_URL ?? "http://localhost:3000",
  token: process.env.HOLLER_TOKEN ?? "",
});

/** 09:00 UTC, `days` before an ISO date. */
function daysBefore(date: string, days: number): Date {
  const d = new Date(`${date}T09:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d;
}

async function main() {
  for (const p of payments) {
    // One key per payment per month, so next month's bill is a new reminder.
    const key = `payment:${p.dueDate.slice(0, 7)}:${p.id}`;

    if (p.paid) {
      // Safe to call every day, even if the reminder never existed.
      await holler.resolve(key);
      continue;
    }

    const { created, changed } = await holler.upsert({
      key,
      title: `Pay ${p.payee} £${p.amountGbp}`,
      dueAt: p.dueDate,
      notifyAt: [daysBefore(p.dueDate, 3), daysBefore(p.dueDate, 0)],
      link: `https://finance.example.com/payments/${p.id}`,
      priority: p.amountGbp >= 200 ? "high" : "normal",
      metadata: { paymentId: p.id },
    });
    console.log(`${key}: ${created ? "created" : changed ? "updated" : "unchanged"}`);
  }

  // A health check, not a payment: "no bank sync in 10 days".
  const staleDays = Math.floor((Date.now() - lastBankSync.getTime()) / 86_400_000);
  if (staleDays >= 10) {
    await holler.upsert({
      key: "bank-sync-stale",
      title: `No bank sync in ${staleDays} days`,
      body: "Open the app and re-run the sync.",
    });
  } else {
    await holler.resolve("bank-sync-stale");
  }
}

await main();
