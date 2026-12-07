import { describe, expect, test } from "bun:test";
import { contentHash } from "../../src/domain/content-hash";
import { isValidTimeZone, parseDueAt, zonedMidnight } from "../../src/domain/time";

describe("zonedMidnight", () => {
  test.each([
    ["UTC", 2026, 12, 15, "2026-12-15T00:00:00.000Z"],
    ["Europe/London (GMT)", 2026, 12, 15, "2026-12-15T00:00:00.000Z"],
    ["Europe/London (BST)", 2026, 7, 1, "2026-06-30T23:00:00.000Z"],
    ["America/New_York", 2026, 12, 15, "2026-12-15T05:00:00.000Z"],
    ["Asia/Kolkata", 2026, 12, 15, "2026-12-14T18:30:00.000Z"],
  ])("%s", (label, y, m, d, expected) => {
    const tz = label.split(" ")[0] as string;
    expect(zonedMidnight(y, m, d, tz).toISOString()).toBe(expected);
  });

  test("handles the day clocks go forward", () => {
    // London springs forward at 01:00 on 29 Mar 2026; midnight is still GMT.
    expect(zonedMidnight(2026, 3, 29, "Europe/London").toISOString()).toBe(
      "2026-03-29T00:00:00.000Z",
    );
    expect(zonedMidnight(2026, 3, 30, "Europe/London").toISOString()).toBe(
      "2026-03-29T23:00:00.000Z",
    );
  });
});

describe("parseDueAt", () => {
  test("a date is an all-day due date at local midnight", () => {
    expect(parseDueAt("2026-07-01", "Europe/London")).toEqual({
      at: new Date("2026-06-30T23:00:00Z"),
      allDay: true,
    });
  });

  test("a datetime is taken as-is", () => {
    expect(parseDueAt("2026-07-01T09:30:00+02:00", "Europe/London")).toEqual({
      at: new Date("2026-07-01T07:30:00Z"),
      allDay: false,
    });
  });
});

test("isValidTimeZone", () => {
  expect(isValidTimeZone("Europe/London")).toBe(true);
  expect(isValidTimeZone("Mars/Olympus")).toBe(false);
});

test("contentHash ignores key order and undefined fields", () => {
  expect(contentHash({ a: 1, b: { y: 2, x: 1 } })).toBe(
    contentHash({ b: { x: 1, y: 2 }, a: 1, c: undefined }),
  );
  expect(contentHash({ a: 1 })).not.toBe(contentHash({ a: 2 }));
});
