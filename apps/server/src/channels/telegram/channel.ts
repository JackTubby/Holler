import type { Channel, OutgoingMessage, SendResult } from "../types";
import { type TelegramApi, TelegramApiError } from "./api";
import { renderButtons, renderText } from "./format";

/** Sends each notification as a Telegram message with Done / Snooze 1d / Open buttons. */
export class TelegramChannel implements Channel {
  readonly name = "telegram";

  constructor(
    private readonly api: TelegramApi,
    private readonly chatId: string,
    private readonly locale: string,
  ) {}

  async send(message: OutgoingMessage): Promise<SendResult> {
    const input = { ...message, locale: this.locale };
    try {
      const sent = await this.api.sendMessage({
        chat_id: this.chatId,
        text: renderText(input),
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        reply_markup: renderButtons(input),
      });
      return { ok: true, externalId: `${sent.chat.id}:${sent.message_id}` };
    } catch (err) {
      if (err instanceof TelegramApiError) {
        return { ok: false, error: err.message, retryable: err.retryable };
      }
      throw err;
    }
  }
}
