# Example: finance app

A daily job from a personal finance app that pushes payment reminders to Holler.

The pattern is the one Holler is designed around: on every run, **upsert every reminder that should exist and resolve the ones that are handled**. Upserts are idempotent, so the app keeps no record of what it already sent.

- Each payment gets one key per month (`payment:2026-12:barclaycard`). Next month's bill is a new reminder; this month's stays done once you tick it.
- Paid items are resolved every run. Resolving an unknown key is fine.
- "No bank sync in N days" is an ordinary reminder that the app upserts while the condition holds and resolves once it clears.

## Run it

```sh
# From the repo root, with Holler running (bun run dev):
bun run holler source:create finance          # prints a token
HOLLER_TOKEN=hlr_… bun examples/finance-app/daily-job.ts
```

Run it twice: the second run reports every reminder as `unchanged`.
