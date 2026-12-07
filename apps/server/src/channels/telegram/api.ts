/** Minimal Telegram Bot API client: just the methods Holler uses. */

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export class TelegramApiError extends Error {
  override name = "TelegramApiError";
  constructor(
    readonly method: string,
    /** HTTP-style code from Telegram, or 0 for a network failure or timeout. */
    readonly code: number,
    readonly description: string,
  ) {
    super(`telegram ${method}: ${code ? `${code} ` : ""}${description}`);
  }

  /** Rate limits, server errors and network failures are worth retrying; the rest aren't. */
  get retryable(): boolean {
    return this.code === 0 || this.code === 429 || this.code >= 500;
  }
}

export interface InlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface TgMessage {
  message_id: number;
  chat: { id: number };
  text?: string;
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage & { from?: { id: number } };
  callback_query?: {
    id: string;
    from: { id: number };
    data?: string;
    message?: TgMessage;
  };
}

export interface SendMessageParams {
  chat_id: string | number;
  text: string;
  parse_mode?: "HTML";
  link_preview_options?: { is_disabled: boolean };
  reply_markup?: { inline_keyboard: InlineButton[][] };
}

export class TelegramApi {
  constructor(
    private readonly token: string,
    private readonly fetchFn: FetchFn = fetch,
    private readonly baseUrl = "https://api.telegram.org",
  ) {}

  async call<T>(
    method: string,
    params: object = {},
    timeoutMs = 10_000,
    signal?: AbortSignal,
  ): Promise<T> {
    const timeout = AbortSignal.timeout(timeoutMs);
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}/bot${this.token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (err) {
      // Never let the token-bearing URL leak into logs or the dashboard.
      const reason = err instanceof Error ? err.name : "unknown";
      throw new TelegramApiError(method, 0, `request failed (${reason})`);
    }
    const body = (await res.json().catch(() => null)) as {
      ok: boolean;
      result?: T;
      error_code?: number;
      description?: string;
    } | null;
    if (!body?.ok) {
      throw new TelegramApiError(
        method,
        body?.error_code ?? res.status,
        body?.description ?? res.statusText,
      );
    }
    return body.result as T;
  }

  sendMessage(params: SendMessageParams) {
    return this.call<TgMessage>("sendMessage", params);
  }

  editMessageText(
    params: Omit<SendMessageParams, "chat_id"> & {
      chat_id: string | number;
      message_id: number;
    },
  ) {
    return this.call<TgMessage | true>("editMessageText", params);
  }

  answerCallbackQuery(callback_query_id: string, text?: string) {
    return this.call<true>("answerCallbackQuery", { callback_query_id, text });
  }

  /** Long-polls for updates. `timeoutSec` is how long Telegram holds the request open. */
  getUpdates(offset: number | undefined, timeoutSec: number, signal?: AbortSignal) {
    return this.call<TgUpdate[]>(
      "getUpdates",
      { offset, timeout: timeoutSec, allowed_updates: ["callback_query", "message"] },
      (timeoutSec + 10) * 1000,
      signal,
    ).catch((err) => {
      if (signal?.aborted) return [];
      throw err;
    });
  }

  setWebhook(url: string, secretToken: string) {
    return this.call<true>("setWebhook", {
      url,
      secret_token: secretToken,
      allowed_updates: ["callback_query", "message"],
    });
  }

  deleteWebhook() {
    return this.call<true>("deleteWebhook", {});
  }
}
