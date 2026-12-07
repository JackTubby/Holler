import type { Priority } from "@holler/schema";

/** Everything a channel needs to render one notification. */
export interface OutgoingMessage {
  notificationId: string;
  /** 1 for the first attempt, 2 for the first retry, … */
  attempt: number;
  scheduledFor: Date;
  reminder: {
    id: string;
    source: string;
    key: string;
    title: string;
    body: string | null;
    link: string | null;
    priority: Priority;
    dueAt: Date | null;
    dueAllDay: boolean;
  };
  /** Link to this reminder in the dashboard, when HOLLER_BASE_URL is set. */
  dashboardUrl: string | null;
  /** IANA timezone for formatting dates. */
  timeZone: string;
}

export type SendResult =
  | { ok: true; externalId?: string }
  | {
      ok: false;
      error: string;
      /** False for errors a retry can't fix, such as a bad credential or a rejected message. */
      retryable: boolean;
    };

/**
 * A way of reaching the owner. Adding a channel means writing one of these and
 * registering it; scheduling, retries and logging are handled for it.
 */
export interface Channel {
  /** Stored on each notification. Keep it stable: renaming orphans scheduled sends. */
  readonly name: string;
  send(message: OutgoingMessage): Promise<SendResult>;
}
