import { describe, expect, test } from "bun:test";
import { MAX_ATTEMPTS, RETRY_DELAYS_MS, retryDelayMs } from "../../src/delivery/backoff";
import { startScheduler } from "../../src/delivery/scheduler";
import type { TickResult } from "../../src/delivery/tick";

const result = (claimed: number): TickResult => ({
  claimed,
  sent: claimed,
  retrying: 0,
  failed: 0,
  cancelled: 0,
});

describe("retryDelayMs", () => {
  test("follows the schedule, then gives up", () => {
    expect(RETRY_DELAYS_MS.map((_, i) => retryDelayMs(i + 1))).toEqual([...RETRY_DELAYS_MS]);
    expect(retryDelayMs(MAX_ATTEMPTS)).toBeNull();
  });
});

describe("startScheduler", () => {
  test("drains a backlog back-to-back, then waits for the interval", async () => {
    const claims = [5, 5, 2, 0];
    let calls = 0;
    const s = startScheduler({
      tick: async () => result(claims[calls++] ?? 0),
      intervalMs: 60_000,
      batchSize: 5,
    });
    await Bun.sleep(20);
    await s.stop();
    // Two full batches, then a short one; the next pass waits a minute.
    expect(calls).toBe(3);
  });

  test("never overlaps passes and survives a failing tick", async () => {
    let running = 0;
    let maxRunning = 0;
    let calls = 0;
    const errors: unknown[] = [];
    const s = startScheduler({
      tick: async () => {
        calls++;
        running++;
        maxRunning = Math.max(maxRunning, running);
        await Bun.sleep(5);
        running--;
        if (calls === 1) throw new Error("db down");
        return result(0);
      },
      intervalMs: 1,
      batchSize: 5,
      onError: (e) => errors.push(e),
    });
    await Bun.sleep(60);
    await s.stop();
    expect(maxRunning).toBe(1);
    expect(errors).toHaveLength(1);
    expect(calls).toBeGreaterThan(2);
  });

  test("stop() waits for the pass in progress", async () => {
    let finished = false;
    const s = startScheduler({
      tick: async () => {
        await Bun.sleep(20);
        finished = true;
        return result(0);
      },
      intervalMs: 60_000,
      batchSize: 5,
    });
    await Bun.sleep(1);
    await s.stop();
    expect(finished).toBe(true);
  });
});
