/**
 * Reminder state machine. Pure functions: given the current state, its schedule
 * and the current time, they return the next state and the schedule changes to
 * apply. Persistence lives elsewhere; this is where the rules are.
 *
 * States: open ──snooze──▶ snoozed ──wake (send at snoozeUntil)──▶ open
 *         open | snoozed ──done (user) / resolve (source)──▶ done
 *         done ──upsert with a changed dueAt──▶ open
 */
import type { ClosedBy, ReminderStatus } from "@holler/schema";
import { uniqueSorted } from "./time";

export interface ReminderState {
  status: ReminderStatus;
  closedBy: ClosedBy | null;
  snoozeUntil: Date | null;
  dueAt: Date | null;
  contentHash: string;
}

/** Distinct send times already on the reminder's schedule. */
export interface Schedule {
  /** Sends waiting to go out. */
  pending: Date[];
  /** Sends that went out, failed for good, or are in flight. Never scheduled again. */
  settled: Date[];
}

export interface ScheduleChange {
  cancel: Date[];
  create: Date[];
}

export interface Transition {
  state: ReminderState;
  schedule: ScheduleChange;
  /** True if the stored reminder differs after the transition. */
  changed: boolean;
}

export interface UpsertTransition extends Transition {
  created: boolean;
}

export class DomainError extends Error {
  constructor(
    readonly code: "snooze_in_past" | "reminder_closed",
    message: string,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

const NO_CHANGE: ScheduleChange = { cancel: [], create: [] };

const has = (dates: Date[], d: Date) => dates.some((x) => x.getTime() === d.getTime());
const sameInstant = (a: Date | null, b: Date | null) =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);

/**
 * Moves the schedule towards `desired`. Pending sends that are already due are
 * left alone so an in-progress reminder is never silently dropped by a resend.
 */
function reconcile(desired: Date[], schedule: Schedule, now: Date): ScheduleChange {
  const create = desired.filter((d) => !has(schedule.pending, d) && !has(schedule.settled, d));
  const cancel = schedule.pending.filter((p) => p > now && !has(desired, p));
  return { cancel, create };
}

function future(dates: Date[], after: Date): Date[] {
  return uniqueSorted(dates).filter((d) => d > after);
}

/** First-time schedule: the future notify times, or one send right now if there are none. */
function freshSchedule(notifyAt: Date[], now: Date): Date[] {
  const times = future(notifyAt, now);
  return times.length > 0 ? times : [now];
}

export interface UpsertArgs {
  existing: { state: ReminderState; schedule: Schedule } | null;
  dueAt: Date | null;
  contentHash: string;
  notifyAt: Date[];
  now: Date;
}

export function planUpsert({
  existing,
  dueAt,
  contentHash,
  notifyAt,
  now,
}: UpsertArgs): UpsertTransition {
  if (!existing) {
    return {
      created: true,
      changed: true,
      state: { status: "open", closedBy: null, snoozeUntil: null, dueAt, contentHash },
      schedule: { cancel: [], create: freshSchedule(notifyAt, now) },
    };
  }

  const { state, schedule } = existing;
  const contentChanged = state.contentHash !== contentHash;

  if (state.status === "done") {
    if (!sameInstant(state.dueAt, dueAt)) {
      // A new due date means a new obligation: reopen and schedule from scratch.
      return {
        created: false,
        changed: true,
        state: { status: "open", closedBy: null, snoozeUntil: null, dueAt, contentHash },
        schedule: reconcile(freshSchedule(notifyAt, now), { ...schedule, pending: [] }, now),
      };
    }
    // Done is sticky: keep the new content, never notify again.
    return {
      created: false,
      changed: contentChanged,
      state: { ...state, dueAt, contentHash },
      schedule: NO_CHANGE,
    };
  }

  if (state.status === "snoozed" && state.snoozeUntil) {
    const until = state.snoozeUntil;
    const desired = [until, ...future(notifyAt, until)];
    return {
      created: false,
      changed: contentChanged,
      state: { ...state, dueAt, contentHash },
      schedule: reconcile(desired, schedule, now),
    };
  }

  return {
    created: false,
    changed: contentChanged,
    state: { ...state, dueAt, contentHash },
    schedule: reconcile(future(notifyAt, now), schedule, now),
  };
}

export function planSnooze(
  state: ReminderState,
  schedule: Schedule,
  until: Date,
  now: Date,
): Transition {
  if (until <= now) throw new DomainError("snooze_in_past", "snooze time must be in the future");
  if (state.status === "done") {
    throw new DomainError("reminder_closed", "a done reminder cannot be snoozed");
  }
  return {
    changed: state.status !== "snoozed" || !sameInstant(state.snoozeUntil, until),
    state: { ...state, status: "snoozed", snoozeUntil: until },
    schedule: {
      cancel: schedule.pending.filter((p) => p < until),
      create: has(schedule.pending, until) ? [] : [until],
    },
  };
}

/** Done (by the user) or resolve (by the source). Safe to repeat. */
export function planClose(state: ReminderState, schedule: Schedule, by: ClosedBy): Transition {
  const cancel = [...schedule.pending];
  if (state.status === "done") {
    return { changed: false, state, schedule: { cancel, create: [] } };
  }
  return {
    changed: true,
    state: { ...state, status: "done", closedBy: by, snoozeUntil: null },
    schedule: { cancel, create: [] },
  };
}

export type DeliveryDecision = "send" | "send-and-reopen" | "cancel";

/** Checked just before a claimed send goes out, since the reminder may have changed. */
export function decideDelivery(state: ReminderState, scheduledFor: Date): DeliveryDecision {
  if (state.status === "done") return "cancel";
  if (state.status === "snoozed") {
    if (state.snoozeUntil && scheduledFor >= state.snoozeUntil) return "send-and-reopen";
    return "cancel";
  }
  return "send";
}
