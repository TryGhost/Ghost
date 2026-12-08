import { Temporal } from 'temporal-polyfill';

/** Returns the current Unix time in whole seconds. */
export function getUnixTime(): number {
  return Math.floor(Date.now() / 1000);
}

// Calendar dates below are ISO "YYYY-MM-DD" strings.

/**
 * Returns the timezone name Intl resolves, or null when Intl rejects it. Intl
 * also accepts UTC offsets and may keep a legacy alias, so a non-null result is
 * not always a canonical IANA name.
 */
export function resolveTimeZone(timeZone: string): string | null {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/**
 * Returns the epoch milliseconds of a calendar date's first instant in a timezone.
 * Where daylight saving skips midnight that is the transition; where it repeats
 * midnight, the first one.
 */
export function startOfLocalDay(date: string, timeZone: string): number {
  return Temporal.PlainDate.from(date).toZonedDateTime({ timeZone }).epochMilliseconds;
}

/** Returns the calendar date of an instant in a timezone. */
export function localDateOf(epochMilliseconds: number, timeZone: string): string {
  return Temporal.Instant.fromEpochMilliseconds(epochMilliseconds)
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .toString();
}

/** Adds whole days to a calendar date. */
export function addDays(date: string, days: number): string {
  return Temporal.PlainDate.from(date).add({ days }).toString();
}

/** Returns the number of days from one calendar date to another, negative when it is earlier. */
export function daysBetween(from: string, to: string): number {
  return Temporal.PlainDate.from(from).until(Temporal.PlainDate.from(to)).days;
}
