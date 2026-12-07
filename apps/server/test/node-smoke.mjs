// Runs the Node bundle of the serverless handler (`bun run build:node`) under
// plain Node against a real database. Keeps the "not tied to Bun" claim honest.
// Needs DATABASE_URL, HOLLER_SCHEDULER=external and TICK_SECRET.
import assert from "node:assert/strict";

const { default: app } = await import("../dist/serverless.mjs");
const auth = { authorization: `Bearer ${process.env.TICK_SECRET}` };

assert.equal((await app.fetch(new Request("http://x/healthz"))).status, 200);
assert.equal((await app.fetch(new Request("http://x/openapi.json"))).status, 200);
const tick = await app.fetch(
  new Request("http://x/internal/tick", { method: "POST", headers: auth }),
);
assert.equal(tick.status, 200, await tick.text());
console.log(`server bundle OK on Node ${process.version}`);
process.exit(0);
