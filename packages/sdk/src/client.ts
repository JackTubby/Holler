import type {
  ApiErrorBody,
  ApiErrorCode,
  ListRemindersOptions,
  ListRemindersResult,
  Reminder,
  ResolveReminderResult,
  UpsertReminderInput,
  UpsertReminderResult,
} from "./types";

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface HollerOptions {
  /** Where your Holler server lives, e.g. `https://holler.example.com`. */
  baseUrl: string;
  /** This app's source token, from `holler source:create <name>`. */
  token: string;
  /** Per-request timeout. Default 10s. */
  timeoutMs?: number;
  /**
   * Extra attempts after a network error, a 429 or a 5xx. Default 2. Every call
   * is idempotent, so retrying is always safe.
   */
  retries?: number;
  /** Custom fetch, for tests or unusual runtimes. Defaults to the global fetch. */
  fetch?: FetchLike;
}

/** An error response from Holler, or a request that never got one. */
export class HollerError extends Error {
  override name = "HollerError";
  constructor(
    message: string,
    /** HTTP status, or 0 when the request failed before a response. */
    readonly status: number,
    readonly code: ApiErrorCode | "network_error",
    readonly details?: unknown,
  ) {
    super(message);
  }
}

const toWire = (d: string | Date) => (d instanceof Date ? d.toISOString() : d);

/**
 * Client for the Holler API.
 *
 * ```ts
 * const holler = new Holler({ baseUrl: "https://holler.example.com", token: process.env.HOLLER_TOKEN! });
 * await holler.upsert({ key: "card:2026-12", title: "Pay card", dueAt: "2026-12-15" });
 * await holler.resolve("card:2026-12");
 * ```
 */
export class Holler {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly fetchFn: FetchLike;

  constructor(opts: HollerOptions) {
    if (!opts.baseUrl) throw new TypeError("Holler: baseUrl is required");
    if (!opts.token) throw new TypeError("Holler: token is required");
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.token = opts.token;
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.retries = opts.retries ?? 2;
    this.fetchFn = opts.fetch ?? ((input, init) => fetch(input, init));
  }

  /**
   * Creates or updates the reminder with `input.key`. Call it as often as you
   * like (e.g. on every run of a daily job): identical sends change nothing, and
   * a reminder the user already marked done stays done unless `dueAt` changes.
   */
  upsert(input: UpsertReminderInput): Promise<UpsertReminderResult> {
    const body = {
      ...input,
      dueAt: input.dueAt === undefined ? undefined : toWire(input.dueAt),
      notifyAt: input.notifyAt?.map(toWire),
    };
    return this.request("POST", "/v1/reminders", body);
  }

  /** Marks a reminder handled. Safe to repeat, and succeeds for keys that don't exist. */
  resolve(key: string): Promise<ResolveReminderResult> {
    return this.request("POST", `/v1/reminders/${encodeURIComponent(key)}/resolve`);
  }

  /** Holds all notifications until `until`, then notifies once. */
  async snooze(key: string, until: string | Date): Promise<Reminder> {
    const res = await this.request<{ reminder: Reminder }>(
      "POST",
      `/v1/reminders/${encodeURIComponent(key)}/snooze`,
      { until: toWire(until) },
    );
    return res.reminder;
  }

  /** One reminder, or null if this app has none with that key. */
  async get(key: string): Promise<Reminder | null> {
    try {
      const res = await this.request<{ reminder: Reminder }>(
        "GET",
        `/v1/reminders/${encodeURIComponent(key)}`,
      );
      return res.reminder;
    } catch (err) {
      if (err instanceof HollerError && err.status === 404) return null;
      throw err;
    }
  }

  /** One page of this app's reminders, newest-updated first. */
  list(opts: ListRemindersOptions = {}): Promise<ListRemindersResult> {
    const qs = new URLSearchParams();
    if (opts.status) qs.set("status", opts.status);
    if (opts.limit !== undefined) qs.set("limit", String(opts.limit));
    if (opts.cursor) qs.set("cursor", opts.cursor);
    const query = qs.size > 0 ? `?${qs}` : "";
    return this.request("GET", `/v1/reminders${query}`);
  }

  /** Every reminder matching `opts`, fetching pages as you iterate. */
  async *listAll(opts: Omit<ListRemindersOptions, "cursor"> = {}): AsyncGenerator<Reminder> {
    let cursor: string | undefined;
    do {
      const page = await this.list({ ...opts, cursor });
      yield* page.reminders;
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let lastError: HollerError | undefined;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      if (attempt > 0) await sleep(backoffMs(attempt));
      let res: Response;
      try {
        res = await this.fetchFn(`${this.baseUrl}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${this.token}`,
            accept: "application/json",
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        lastError = new HollerError(`request to Holler failed: ${reason}`, 0, "network_error");
        continue;
      }

      if (res.ok) return (await res.json()) as T;

      const parsed = (await res.json().catch(() => null)) as ApiErrorBody | null;
      lastError = new HollerError(
        parsed?.error?.message ?? `Holler responded ${res.status}`,
        res.status,
        parsed?.error?.code ?? (res.status >= 500 ? "internal" : "invalid_request"),
        parsed?.error?.details,
      );
      if (res.status !== 429 && res.status < 500) throw lastError;
    }
    throw lastError ?? new HollerError("request failed", 0, "network_error");
  }
}

function backoffMs(attempt: number): number {
  const base = 250 * 2 ** (attempt - 1);
  return base + Math.floor(Math.random() * base);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
