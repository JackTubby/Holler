import type { TickResult } from "./tick";

export interface SchedulerOptions {
  tick: () => Promise<TickResult>;
  intervalMs: number;
  /** Claim size; a full batch means more may be waiting, so the next pass runs at once. */
  batchSize: number;
  onError?: (err: unknown) => void;
}

/**
 * Runs `tick` every `intervalMs` inside this process, never two at once. Used
 * when HOLLER_SCHEDULER=internal; with `external`, a cron calls /internal/tick.
 */
export function startScheduler({ tick, intervalMs, batchSize, onError }: SchedulerOptions) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;

  const loop = async () => {
    let drain = true;
    while (drain && !stopped) {
      try {
        drain = (await tick()).claimed >= batchSize;
      } catch (err) {
        (onError ?? console.error)(err);
        drain = false;
      }
    }
    if (!stopped) timer = setTimeout(schedule, intervalMs);
  };
  const schedule = () => {
    running = loop();
  };

  schedule();

  return {
    /** Stops after the pass in progress, if any, finishes. */
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
