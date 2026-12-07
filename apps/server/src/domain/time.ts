/** Injected clock so scheduling logic is deterministic in tests. */
export type Clock = () => Date;
export const systemClock: Clock = () => new Date();

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Offset of `timeZone` from UTC at `instant`, in milliseconds (e.g. +3_600_000 for BST). */
export function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return asUtc - (instant.getTime() - instant.getMilliseconds());
}

/** UTC instant of local midnight on `y-m-d` in `timeZone`, DST-correct. */
export function zonedMidnight(year: number, month: number, day: number, timeZone: string): Date {
  return zonedDateTime(year, month, day, 0, 0, timeZone);
}

/** UTC instant of a local wall-clock time in `timeZone`. */
export function zonedDateTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  let guess = naive - zoneOffsetMs(new Date(naive), timeZone);
  // Re-check once: the offset at the true instant can differ across a DST change.
  guess = naive - zoneOffsetMs(new Date(guess), timeZone);
  return new Date(guess);
}

export interface ParsedDue {
  at: Date;
  allDay: boolean;
}

/** Parses a validated `dueAt`: a date-only value is local midnight in `timeZone`. */
export function parseDueAt(value: string, timeZone: string): ParsedDue {
  const m = DATE_ONLY.exec(value);
  if (m) {
    return { at: zonedMidnight(Number(m[1]), Number(m[2]), Number(m[3]), timeZone), allDay: true };
  }
  return { at: new Date(value), allDay: false };
}

const LOCAL_DATETIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** Parses an `<input type="datetime-local">` value as wall-clock time in `timeZone`. */
export function parseLocalDateTime(value: string, timeZone: string): Date | null {
  const m = LOCAL_DATETIME.exec(value);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  return zonedDateTime(y, mo, d, h, mi, timeZone);
}

/** Formats a date for people, in their timezone and locale. */
export function formatDate(
  at: Date,
  opts: { timeZone: string; locale: string; withTime?: boolean; withYear?: boolean },
): string {
  return new Intl.DateTimeFormat(opts.locale, {
    timeZone: opts.timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(opts.withYear ? { year: "numeric" } : {}),
    ...(opts.withTime === false ? {} : { hour: "2-digit", minute: "2-digit" }),
  }).format(at);
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Sorted, de-duplicated copy of `dates` (compared at millisecond precision). */
export function uniqueSorted(dates: Iterable<Date>): Date[] {
  const ms = [...new Set([...dates].map((d) => d.getTime()))].sort((a, b) => a - b);
  return ms.map((t) => new Date(t));
}
