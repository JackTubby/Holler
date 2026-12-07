/**
 * Handles what the owner does in Telegram: button presses (Done, Snooze 1d)
 * and `/start`. Updates arrive by long polling or by webhook; both call the
 * same handler.
 */
import { DomainError } from "../../domain/reminder";
import type { Clock } from "../../domain/time";
import type { ReminderService } from "../../services/reminders";
import { type TelegramApi, TelegramApiError, type TgUpdate } from "./api";
import { callbackData, type Outcome, renderButtons, renderText } from "./format";

export const SNOOZE_MS = 24 * 60 * 60 * 1000;

export interface UpdateHandlerDeps {
  api: TelegramApi;
  /** Only this chat may act on reminders. */
  chatId: string;
  reminders: ReminderService;
  clock: Clock;
  timeZone: string;
  locale: string;
  baseUrl: string | null;
}

export type UpdateHandler = (update: TgUpdate) => Promise<void>;

export function createUpdateHandler(deps: UpdateHandlerDeps): UpdateHandler {
  const { api, chatId, reminders, clock } = deps;

  async function onCallback(cq: NonNullable<TgUpdate["callback_query"]>) {
    const msg = cq.message;
    if (!msg || String(msg.chat.id) !== chatId) {
      await api.answerCallbackQuery(cq.id, "This chat can't act on reminders.");
      return;
    }
    const parsed = callbackData.parse(cq.data);
    if (!parsed) {
      await api.answerCallbackQuery(cq.id);
      return;
    }

    let outcome: Outcome;
    let notice: string;
    if (parsed.action === "done") {
      const row = await reminders.close({ id: parsed.id }, "user");
      if (!row)
        return void (await api.answerCallbackQuery(cq.id, "This reminder no longer exists."));
      outcome = { kind: "done" };
      notice = "Marked done";
    } else {
      const until = new Date(clock().getTime() + SNOOZE_MS);
      try {
        const row = await reminders.snooze({ id: parsed.id }, until);
        if (!row) {
          return void (await api.answerCallbackQuery(cq.id, "This reminder no longer exists."));
        }
        outcome = { kind: "snoozed", until };
        notice = "Snoozed for a day";
      } catch (err) {
        if (!(err instanceof DomainError && err.code === "reminder_closed")) throw err;
        outcome = { kind: "done" };
        notice = "Already done";
      }
    }

    await api.answerCallbackQuery(cq.id, notice);
    const view = await reminders.view(parsed.id);
    if (!view) return;
    const input = {
      reminder: { ...view.reminder, source: view.source },
      dashboardUrl: deps.baseUrl ? `${deps.baseUrl}/dashboard/reminders/${view.reminder.id}` : null,
      timeZone: deps.timeZone,
      locale: deps.locale,
    };
    try {
      await api.editMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderText(input, outcome),
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        reply_markup: renderButtons(input, outcome),
      });
    } catch (err) {
      // Pressing the same button twice leaves the text unchanged; Telegram reports that as an error.
      if (!(err instanceof TelegramApiError && /not modified/i.test(err.description))) throw err;
    }
  }

  return async (update) => {
    if (update.callback_query) return onCallback(update.callback_query);
    const msg = update.message;
    if (msg?.text?.startsWith("/start") && String(msg.chat.id) === chatId) {
      await api.sendMessage({
        chat_id: msg.chat.id,
        text: "Holler is connected. Reminders will arrive in this chat.",
      });
    }
  };
}

/**
 * Long-polls Telegram for updates. Needs no public URL, so it suits a server
 * behind NAT. Clears any webhook first, since Telegram allows only one mode.
 */
export function startPolling(opts: {
  api: TelegramApi;
  handle: UpdateHandler;
  timeoutSec?: number;
  onError?: (err: unknown) => void;
}) {
  const { api, handle, timeoutSec = 25, onError = console.error } = opts;
  const abort = new AbortController();
  let offset: number | undefined;

  const run = async () => {
    await api.deleteWebhook().catch(onError);
    while (!abort.signal.aborted) {
      try {
        const updates = await api.getUpdates(offset, timeoutSec, abort.signal);
        for (const update of updates) {
          offset = update.update_id + 1;
          await handle(update).catch(onError);
        }
      } catch (err) {
        onError(err);
        await new Promise((r) => setTimeout(r, 5_000));
      }
    }
  };
  const running = run();

  return {
    async stop() {
      abort.abort();
      await Promise.race([running, new Promise((r) => setTimeout(r, 1_000))]);
    },
  };
}
