import { describe, expect, test } from "bun:test";
import { createApp } from "../src/app";

describe("GET /healthz", () => {
  test("returns ok", async () => {
    const res = await createApp().request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});
