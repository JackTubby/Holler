// Imports the built package in plain Node, the way a consumer would. Catches
// bundling mistakes that unit tests (which run the TypeScript source) can't:
// a missing export fails this import outright.
import assert from "node:assert/strict";
import { Holler, HollerError, verifyWebhook, WebhookVerificationError } from "../dist/index.js";

assert.equal(typeof verifyWebhook, "function");
assert.equal(typeof WebhookVerificationError, "function");
const client = new Holler({
  baseUrl: "http://127.0.0.1:9",
  token: "t",
  retries: 0,
  timeoutMs: 500,
});
const err = await client.resolve("k").catch((e) => e);
assert.ok(err instanceof HollerError && err.code === "network_error");
console.log(`holler-sdk dist OK on Node ${process.version}`);
