import type { Config } from "../config";
import { TelegramApi } from "./telegram/api";
import { TelegramChannel } from "./telegram/channel";
import type { Channel } from "./types";
import { WebhookChannel } from "./webhook";

/** Builds the channels the config enables. Each is on when its env vars are set. */
export function buildChannels(config: Pick<Config, "telegram" | "webhook" | "locale">) {
  const channels: Channel[] = [];
  const telegramApi = config.telegram ? new TelegramApi(config.telegram.botToken) : null;
  if (config.telegram && telegramApi) {
    channels.push(new TelegramChannel(telegramApi, config.telegram.chatId, config.locale));
  }
  if (config.webhook) {
    channels.push(new WebhookChannel(config.webhook.url, config.webhook.secret));
  }
  return { channels, telegramApi };
}
