import { describe, expect, test } from "bun:test";
import {
  DomainError,
  decideDelivery,
  planClose,
  planSnooze,
  planUpsert,
  type ReminderState,
  type Schedule,
} from "../../src/domain/reminder";

const now = new Date("2026-12-10T12:00:00Z");
const at = (iso: string) => new Date(iso);
const iso = (dates: Date[]) => dates.map((d) => d.toISOString());

const openState = (over: Partial<ReminderState> = {}): ReminderState => ({
  status: "open",
  closedBy: null,
  snoozeUntil: null,
  dueAt: at("2026-12-15T00:00:00Z"),
  contentHash: "h1",
  ...over,
});
const emptySchedule: Schedule = { pending: [], settled: [] };

describe("planUpsert: new reminder", () => {
  test("schedules each future notifyAt, de-duplicated and sorted", () => {
    const t = planUpsert({
      existing: null,
      dueAt: null,
      contentHash: "h1",
      notifyAt: [
        at("2026-12-15T08:00:00Z"),
        at("2026-12-12T09:00:00Z"),
        at("2026-12-12T09:00:00Z"),
      ],
      now,
    });
    expect(t.created).toBe(true);
    expect(t.state.status).toBe("open");
    expect(iso(t.schedule.create)).toEqual([
      "2026-12-12T09:00:00.000Z",
      "2026-12-15T08:00:00.000Z",
    ]);
  });

  test("sends once immediately when notifyAt is missing", () => {
    const t = planUpsert({ existing: null, dueAt: null, contentHash: "h1", notifyAt: [], now });
    expect(t.schedule.create).toEqual([now]);
  });

  test("past notifyAt times collapse into one immediate send", () => {
    const t = planUpsert({
      existing: null,
      dueAt: null,
      contentHash: "h1",
      notifyAt: [at("2026-12-01T09:00:00Z"), at("2026-12-02T09:00:00Z")],
      now,
    });
    expect(t.schedule.create).toEqual([now]);
  });
});

describe("planUpsert: open reminder", () => {
  test("an identical resend changes nothing", () => {
    const schedule: Schedule = { pending: [at("2026-12-12T09:00:00Z")], settled: [] };
    const t = planUpsert({
      existing: { state: openState(), schedule },
      dueAt: at("2026-12-15T00:00:00Z"),
      contentHash: "h1",
      notifyAt: [at("2026-12-12T09:00:00Z")],
      now,
    });
    expect(t.changed).toBe(false);
    expect(t.schedule).toEqual({ cancel: [], create: [] });
  });

  test("replaces future pending sends with the new set", () => {
    const schedule: Schedule = { pending: [at("2026-12-12T09:00:00Z")], settled: [] };
    const t = planUpsert({
      existing: { state: openState(), schedule },
      dueAt: at("2026-12-15T00:00:00Z"),
      contentHash: "h2",
      notifyAt: [at("2026-12-13T09:00:00Z")],
      now,
    });
    expect(t.changed).toBe(true);
    expect(iso(t.schedule.cancel)).toEqual(["2026-12-12T09:00:00.000Z"]);
    expect(iso(t.schedule.create)).toEqual(["2026-12-13T09:00:00.000Z"]);
  });

  test("never re-sends a time that already went out", () => {
    const schedule: Schedule = { pending: [], settled: [at("2026-12-12T09:00:00Z")] };
    const t = planUpsert({
      existing: { state: openState(), schedule },
      dueAt: at("2026-12-15T00:00:00Z"),
      contentHash: "h1",
      notifyAt: [at("2026-12-12T09:00:00Z")],
      now: at("2026-12-11T00:00:00Z"),
    });
    expect(t.schedule.create).toEqual([]);
  });

  test("keeps a pending send that is already due", () => {
    const due = at("2026-12-10T11:59:00Z");
    const t = planUpsert({
      existing: { state: openState(), schedule: { pending: [due], settled: [] } },
      dueAt: at("2026-12-15T00:00:00Z"),
      contentHash: "h1",
      notifyAt: [],
      now,
    });
    expect(t.schedule.cancel).toEqual([]);
  });
});

describe("planUpsert: snoozed reminder", () => {
  const until = at("2026-12-11T12:00:00Z");
  const state = openState({ status: "snoozed", snoozeUntil: until });

  test("stays snoozed and suppresses notify times before the snooze ends", () => {
    const t = planUpsert({
      existing: { state, schedule: { pending: [until], settled: [] } },
      dueAt: state.dueAt,
      contentHash: "h2",
      notifyAt: [at("2026-12-10T18:00:00Z"), at("2026-12-14T09:00:00Z")],
      now,
    });
    expect(t.state.status).toBe("snoozed");
    expect(iso(t.schedule.create)).toEqual(["2026-12-14T09:00:00.000Z"]);
    expect(t.schedule.cancel).toEqual([]);
  });
});

describe("planUpsert: done reminder", () => {
  const state = openState({ status: "done", closedBy: "user" });

  test("stays done when only the content changes", () => {
    const t = planUpsert({
      existing: { state, schedule: emptySchedule },
      dueAt: state.dueAt,
      contentHash: "h2",
      notifyAt: [at("2026-12-14T09:00:00Z")],
      now,
    });
    expect(t.state.status).toBe("done");
    expect(t.state.contentHash).toBe("h2");
    expect(t.changed).toBe(true);
    expect(t.schedule).toEqual({ cancel: [], create: [] });
  });

  test("reopens and reschedules when dueAt changes", () => {
    const t = planUpsert({
      existing: { state, schedule: emptySchedule },
      dueAt: at("2027-01-15T00:00:00Z"),
      contentHash: "h2",
      notifyAt: [at("2027-01-12T09:00:00Z")],
      now,
    });
    expect(t.state).toMatchObject({ status: "open", closedBy: null });
    expect(iso(t.schedule.create)).toEqual(["2027-01-12T09:00:00.000Z"]);
  });

  test("reopens with an immediate send if all notify times have passed", () => {
    const t = planUpsert({
      existing: { state, schedule: emptySchedule },
      dueAt: at("2026-12-11T00:00:00Z"),
      contentHash: "h1",
      notifyAt: [],
      now,
    });
    expect(t.schedule.create).toEqual([now]);
  });
});

describe("planSnooze", () => {
  const until = at("2026-12-11T12:00:00Z");

  test("cancels sends before the snooze ends and queues one at the end", () => {
    const schedule: Schedule = {
      pending: [at("2026-12-10T11:00:00Z"), at("2026-12-10T18:00:00Z"), at("2026-12-14T09:00:00Z")],
      settled: [],
    };
    const t = planSnooze(openState(), schedule, until, now);
    expect(t.state).toMatchObject({ status: "snoozed", snoozeUntil: until });
    expect(iso(t.schedule.cancel)).toEqual([
      "2026-12-10T11:00:00.000Z",
      "2026-12-10T18:00:00.000Z",
    ]);
    expect(t.schedule.create).toEqual([until]);
  });

  test("rejects a time in the past", () => {
    expect(() => planSnooze(openState(), emptySchedule, at("2026-12-10T11:00:00Z"), now)).toThrow(
      DomainError,
    );
  });

  test("rejects snoozing a done reminder", () => {
    const done = openState({ status: "done", closedBy: "source" });
    expect(() => planSnooze(done, emptySchedule, until, now)).toThrow(DomainError);
  });
});

describe("planClose", () => {
  test("closes and cancels every pending send", () => {
    const pending = [at("2026-12-12T09:00:00Z")];
    const t = planClose(openState(), { pending, settled: [] }, "source");
    expect(t.state).toMatchObject({ status: "done", closedBy: "source", snoozeUntil: null });
    expect(t.schedule.cancel).toEqual(pending);
  });

  test("is idempotent and keeps who closed it first", () => {
    const done = openState({ status: "done", closedBy: "user" });
    const t = planClose(done, emptySchedule, "source");
    expect(t.changed).toBe(false);
    expect(t.state.closedBy).toBe("user");
  });
});

describe("decideDelivery", () => {
  const until = at("2026-12-11T12:00:00Z");
  const snoozed = openState({ status: "snoozed", snoozeUntil: until });

  test.each([
    ["open", openState(), now, "send"],
    ["done", openState({ status: "done", closedBy: "user" }), now, "cancel"],
    ["snoozed, before wake", snoozed, now, "cancel"],
    ["snoozed, wake-up send", snoozed, until, "send-and-reopen"],
  ] as const)("%s → %s", (_, state, scheduledFor, expected) => {
    expect(decideDelivery(state, scheduledFor)).toBe(expected);
  });
});
