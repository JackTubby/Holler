/**
 * End-to-end: the published SDK against the real server and database, and the
 * server's webhook signatures against the SDK's verifier.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Holler, HollerError, type WebhookPayload as SdkPayload, verifyWebhook } from "holler-sdk";
import type { OutgoingMessage } from "../src/channels/types";
import { type WebhookPayload as ServerPayload, WebhookChannel } from "../src/channels/webhook";
import { testApp } from "./helpers/app";
import { setupTestDb, type TestDb } from "./helpers/db";

let t: TestDb;
let h: ReturnType<typeof testApp>;
let holler: Holler;

beforeAll(async () => {
  t = await setupTestDb();
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  h = testApp(t);
  const { token } = await h.services.sources.create("finance");
  holler = new Holler({
    baseUrl: "http://holler.local",
    token,
    retries: 0,
    fetch: (input, init) => Promise.resolve(h.app.request(input, init)),
  });
});

describe("SDK against the server", () => {
  test("the full lifecycle works through the client", async () => {
    const created = await holler.upsert({
      key: "card:2026-12",
      title: "Pay card",
      dueAt: "2026-12-15",
      notifyAt: [new Date("2026-12-12T09:00:00Z")],
      metadata: { amount: 250 },
    });
    expect(created).toMatchObject({
      created: true,
      reminder: { status: "open", metadata: { amount: 250 } },
    });

    const again = await holler.upsert({
      key: "card:2026-12",
      title: "Pay card",
      dueAt: "2026-12-15",
      notifyAt: ["2026-12-12T09:00:00Z"],
      metadata: { amount: 250 },
    });
    expect(again).toMatchObject({ created: false, changed: false });

    expect((await holler.snooze("card:2026-12", new Date("2026-12-13T09:00:00Z"))).status).toBe(
      "snoozed",
    );
    expect((await holler.get("card:2026-12"))?.status).toBe("snoozed");
    expect(await holler.get("missing")).toBeNull();

    expect((await holler.resolve("card:2026-12")).reminder?.status).toBe("done");
    expect(await holler.resolve("never-existed")).toEqual({ resolved: false, reminder: null });

    const all = [];
    for await (const r of holler.listAll({ limit: 1 })) all.push(r.key);
    expect(all).toEqual(["card:2026-12"]);
  });

  test("API errors arrive as typed HollerErrors", async () => {
    const err = await holler.upsert({ key: "has spaces", title: "x" }).catch((e) => e);
    expect(err).toBeInstanceOf(HollerError);
    expect(err).toMatchObject({ status: 422, code: "invalid_request" });

    const bad = new Holler({
      baseUrl: "http://holler.local",
      token: "hlr_wrong",
      retries: 0,
      fetch: (input, init) => Promise.resolve(h.app.request(input, init)),
    });
    await expect(bad.list()).rejects.toMatchObject({ status: 401, code: "unauthorized" });
  });
});

describe("webhook signatures", () => {
  test("what the server signs, the SDK verifies", async () => {
    // Compile-time: the payload the server sends is the payload the SDK describes.
    const sameShape: [ServerPayload] extends [SdkPayload]
      ? [SdkPayload] extends [ServerPayload]
        ? true
        : false
      : false = true;
    expect(sameShape).toBe(true);

    let captured: Request | undefined;
    const channel = new WebhookChannel(
      "https://hooks.example.com",
      "whsec-0123456789abcdef",
      async (url, init) => {
        captured = new Request(url, init);
        return new Response(null, { status: 204 });
      },
    );
    const message: OutgoingMessage = {
      notificationId: "n1",
      attempt: 1,
      scheduledFor: new Date("2026-12-12T09:00:00Z"),
      reminder: {
        id: "r1",
        source: "finance",
        key: "k",
        title: "Pay card",
        body: null,
        link: null,
        priority: "normal",
        dueAt: null,
        dueAllDay: false,
      },
      dashboardUrl: null,
      timeZone: "UTC",
    };
    expect(await channel.send(message)).toEqual({ ok: true });
    if (!captured) throw new Error("no request");

    const payload = await verifyWebhook({
      secret: "whsec-0123456789abcdef",
      body: await captured.text(),
      headers: captured.headers,
    });
    expect(payload).toMatchObject({ id: "n1", reminder: { title: "Pay card" } });
  });
});
