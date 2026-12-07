import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createApp } from "../../src/app";
import type { TgUpdate } from "../../src/channels/telegram/api";
import { TelegramChannel } from "../../src/channels/telegram/channel";
import { startPolling } from "../../src/channels/telegram/updates";
import type { OutgoingMessage } from "../../src/channels/types";
import { testClock } from "../helpers/app";
import { setupTestDb, type TestDb } from "../helpers/db";
import { fakeTelegram } from "../helpers/telegram";

const CHAT = "4242";
const SECRET = "webhook-secret-0123456789";

let t: TestDb;
beforeAll(async () => {
  t = await setupTestDb();
});
afterAll(() => t.close());

const message = (over: Partial<OutgoingMessage["reminder"]> = {}): OutgoingMessage => ({
  notificationId: "n1",
  attempt: 1,
  scheduledFor: new Date("2026-12-12T09:00:00Z"),
  reminder: {
    id: "0b8a4c6e-1234-4abc-9def-0123456789ab",
    source: "finance",
    key: "k",
    title: "Pay card",
    body: null,
    link: null,
    priority: "normal",
    dueAt: null,
    dueAllDay: false,
    ...over,
  },
  dashboardUrl: null,
  timeZone: "UTC",
});

describe("TelegramChannel", () => {
  test("sends HTML with buttons to the configured chat", async () => {
    const tg = fakeTelegram();
    const result = await new TelegramChannel(tg.api, CHAT, "en-GB").send(message());
    expect(result).toEqual({ ok: true, externalId: `${CHAT}:100` });
    expect(tg.callsTo("sendMessage")[0]).toMatchObject({
      chat_id: CHAT,
      parse_mode: "HTML",
      text: expect.stringContaining("<b>Pay card</b>"),
      reply_markup: { inline_keyboard: [[{ text: "✅ Done" }, { text: "💤 Snooze 1d" }]] },
    });
  });

  test.each([
    [{ ok: false as const, error_code: 429, description: "Too Many Requests" }, true],
    [{ ok: false as const, error_code: 502, description: "Bad Gateway" }, true],
    [{ ok: false as const, error_code: 403, description: "bot was blocked by the user" }, false],
    [{ ok: false as const, error_code: 400, description: "chat not found" }, false],
  ])("maps %p to retryable=%p", async (reply, retryable) => {
    const tg = fakeTelegram();
    tg.reply("sendMessage", reply);
    const result = await new TelegramChannel(tg.api, CHAT, "en-GB").send(message());
    expect(result).toMatchObject({ ok: false, retryable });
  });

  test("a network failure is retryable and never leaks the bot token", async () => {
    const tg = fakeTelegram();
    tg.reply(
      "sendMessage",
      new TypeError("fetch failed: https://api.telegram.org/bot123:SECRET-TOKEN"),
    );
    const result = await new TelegramChannel(tg.api, CHAT, "en-GB").send(message());
    expect(result).toMatchObject({ ok: false, retryable: true });
    expect(JSON.stringify(result)).not.toContain("SECRET-TOKEN");
  });
});

describe("button presses", () => {
  let tg: ReturnType<typeof fakeTelegram>;
  let h: ReturnType<typeof createApp>;
  let clock: ReturnType<typeof testClock>;
  let reminderId: string;

  beforeEach(async () => {
    await t.reset();
    tg = fakeTelegram();
    clock = testClock();
    h = createApp({
      config: { timeZone: "UTC", baseUrl: "https://holler.example.com", locale: "en-GB" },
      db: t.db,
      clock,
      channels: [],
      telegram: { api: tg.api, chatId: CHAT, webhookSecret: SECRET },
      log: () => {},
    });
    const { source } = await h.services.sources.create("finance");
    reminderId = (
      await h.services.reminders.upsert(source.id, {
        key: "card",
        title: "Pay card",
        priority: "normal",
      })
    ).reminder.id;
  });

  const press = (data: string, chatId = Number(CHAT)): TgUpdate => ({
    update_id: 1,
    callback_query: {
      id: "cq1",
      from: { id: chatId },
      data,
      message: { message_id: 7, chat: { id: chatId } },
    },
  });

  const webhook = (update: TgUpdate, secret = SECRET) =>
    h.app.request("/telegram/webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret },
      body: JSON.stringify(update),
    });

  test("Done closes the reminder and updates the message", async () => {
    expect((await webhook(press(`d:${reminderId}`))).status).toBe(200);

    const r = await h.services.reminders.get({ id: reminderId });
    expect(r).toMatchObject({ status: "done", closedBy: "user" });
    expect(tg.callsTo("answerCallbackQuery")).toEqual([
      { callback_query_id: "cq1", text: "Marked done" },
    ]);
    expect(tg.callsTo("editMessageText")[0]).toMatchObject({
      chat_id: Number(CHAT),
      message_id: 7,
      text: expect.stringContaining("✅ <b>Done</b>"),
      reply_markup: {
        inline_keyboard: [
          [{ text: "Open ↗", url: `https://holler.example.com/dashboard/reminders/${reminderId}` }],
        ],
      },
    });
  });

  test("Snooze 1d snoozes for 24 hours", async () => {
    await webhook(press(`s:${reminderId}`));
    const r = await h.services.reminders.get({ id: reminderId });
    expect(r?.status).toBe("snoozed");
    expect(r?.snoozeUntil?.getTime()).toBe(clock().getTime() + 24 * 60 * 60 * 1000);
    expect(tg.callsTo("editMessageText")[0]?.text).toContain("💤 Snoozed until");
  });

  test("Snooze on a done reminder reports it is already done", async () => {
    await webhook(press(`d:${reminderId}`));
    tg.reply("editMessageText", {
      ok: false,
      error_code: 400,
      description: "Bad Request: message is not modified",
    });
    expect((await webhook(press(`s:${reminderId}`))).status).toBe(200);
    expect(tg.callsTo("answerCallbackQuery")[1]).toMatchObject({ text: "Already done" });
    expect((await h.services.reminders.get({ id: reminderId }))?.status).toBe("done");
  });

  test("presses from another chat are refused", async () => {
    await webhook(press(`d:${reminderId}`, 999));
    expect((await h.services.reminders.get({ id: reminderId }))?.status).toBe("open");
    expect(tg.callsTo("answerCallbackQuery")[0]?.text).toMatch(/can't act/);
  });

  test("an unknown reminder gets a polite answer", async () => {
    await webhook(press("d:00000000-0000-4000-8000-000000000000"));
    expect(tg.callsTo("answerCallbackQuery")[0]?.text).toMatch(/no longer exists/);
  });

  test("the webhook rejects a wrong secret", async () => {
    expect((await webhook(press(`d:${reminderId}`), "wrong")).status).toBe(401);
    expect((await h.services.reminders.get({ id: reminderId }))?.status).toBe("open");
  });

  test("/start from the owner's chat confirms the connection", async () => {
    await webhook({
      update_id: 2,
      message: { message_id: 1, chat: { id: Number(CHAT) }, text: "/start" },
    });
    expect(tg.callsTo("sendMessage")[0]?.text).toMatch(/connected/);
  });

  test("polling clears any webhook, handles updates and advances the offset", async () => {
    tg.reply("getUpdates", { ok: true, result: [{ ...press(`d:${reminderId}`), update_id: 41 }] });
    const handled: number[] = [];
    const poller = startPolling({
      api: tg.api,
      handle: async (u) => {
        handled.push(u.update_id);
        if (h.telegramUpdates) await h.telegramUpdates(u);
      },
      timeoutSec: 0,
    });
    await Bun.sleep(30);
    await poller.stop();

    expect(tg.calls[0]?.method).toBe("deleteWebhook");
    expect(handled).toEqual([41]);
    expect(tg.callsTo("getUpdates")[1]).toMatchObject({ offset: 42 });
    expect((await h.services.reminders.get({ id: reminderId }))?.status).toBe("done");
  });
});
