import errors from '@tryghost/errors';
import { z } from 'zod';

const databaseDateInput = z.union([z.date(), z.string(), z.number()]);

export type DatabaseDate = z.input<typeof databaseDateInput>;

/**
 * The date strings the codec reads: `YYYY-MM-DD`, optionally followed by a space or `T` and
 * `HH:MM:SS`; after the time, a fraction of 1 to 9 digits; then `Z` or `±HH:MM`. A signed six-digit
 * year, which `toISOString()` writes only before year 0 and after 9999, is read in the form with `T`
 * only, and with a plus sign only after 9999.
 */
const DATABASE_DATE =
  /^(?:(\d{4})|(\+(?!00)\d{6}|-\d{6})(?=-\d{2}-\d{2}T))-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;

const invalidDatabaseDate = () =>
  new errors.InternalServerError({ message: 'Invalid database date' });

/** Reads a date string, without an offset as UTC, or returns `null` when it is not one. */
const parseDatabaseDateString = (value: string): Date | null => {
  const match = DATABASE_DATE.exec(value);

  if (!match) {
    return null;
  }

  const [, year4, year6, month, day, hours = '0', minutes = '0', seconds = '0', fraction, offset] =
    match;
  const parts = {
    // `-000000` is not a year ISO 8601 allows; `toISOString()` writes year 0 as `0000`.
    year: year6 === '-000000' ? Number.NaN : Number(year4 ?? year6),
    month: Number(month) - 1,
    day: Number(day),
    hours: Number(hours),
    minutes: Number(minutes),
    seconds: Number(seconds),
  };
  const date = new Date(0);

  // `Date.UTC` reads years 0 to 99 as 1900 to 1999, so set the year, month and day together, which
  // also keeps 29 February in a leap year before 100.
  date.setUTCFullYear(parts.year, parts.month, parts.day);
  // The fraction is cut to milliseconds, never rounded.
  date.setUTCHours(
    parts.hours,
    parts.minutes,
    parts.seconds,
    Number((fraction ?? '').padEnd(3, '0').slice(0, 3)),
  );

  // A part out of range, such as 30 February, `24:00:00` or second 60, rolls the date over. Check
  // the calendar date and time before the offset moves them.
  if (
    date.getUTCFullYear() !== parts.year ||
    date.getUTCMonth() !== parts.month ||
    date.getUTCDate() !== parts.day ||
    date.getUTCHours() !== parts.hours ||
    date.getUTCMinutes() !== parts.minutes ||
    date.getUTCSeconds() !== parts.seconds
  ) {
    return null;
  }

  if (offset && offset !== 'Z') {
    const sign = offset.startsWith('-') ? -1 : 1;
    const offsetMinutes = Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6));

    return new Date(date.getTime() - sign * offsetMinutes * 60_000);
  }

  return date;
};

const parseDatabaseDate = (date: DatabaseDate): Date => {
  const input = databaseDateInput.safeParse(date);

  if (!input.success) {
    throw invalidDatabaseDate();
  }

  // A number is epoch milliseconds; `new Date` cuts a fraction toward zero. A Date is copied.
  const parsed =
    typeof input.data === 'string'
      ? parseDatabaseDateString(input.data)
      : new Date(typeof input.data === 'number' ? input.data : input.data.getTime());

  if (!parsed || Number.isNaN(parsed.getTime())) {
    throw invalidDatabaseDate();
  }

  return parsed;
};

const pad = (value: number, length = 2) => String(value).padStart(length, '0');

/**
 * A year as four digits at least, and with a minus sign before year 0: `0099`, `10000`, `-0001`, as
 * the test "a Date before year 0" pins.
 */
const formatYear = (year: number) => (year < 0 ? `-${pad(-year, 4)}` : pad(year, 4));

// Raw Knex queries need this UTC datetime format for consistent MySQL and SQLite behavior.
export const toDatabaseDate = (date: DatabaseDate): string => {
  const parsed = parseDatabaseDate(date);

  return (
    `${formatYear(parsed.getUTCFullYear())}-${pad(parsed.getUTCMonth() + 1)}-${pad(parsed.getUTCDate())} ` +
    `${pad(parsed.getUTCHours())}:${pad(parsed.getUTCMinutes())}:${pad(parsed.getUTCSeconds())}`
  );
};

export const fromDatabaseDate = (date: DatabaseDate): Date => parseDatabaseDate(date);

/**
 * The time now as a datetime column holds it: to the second. A write that stores it can return it
 * as a later read of the row will.
 */
export const databaseNow = (): Date => new Date(Math.floor(Date.now() / 1000) * 1000);

// A zod codec for datetime columns: MySQL returns a Date, SQLite a string/number;
// normalise to a Date on read and pass a Date through on write.
// On SQLite, Knex binds the Date that DbDate passes through as epoch milliseconds (stored as
// INTEGER) while toDatabaseDate writes TEXT; SQLite orders INTEGER before TEXT, so never compare
// or order those two representations.
export const DbDate = z.codec(databaseDateInput, z.date(), {
  decode: fromDatabaseDate,
  encode: (date) => date,
});

/**
 * A datetime as text in the database's format, where no driver turns it into a Date, as inside
 * JSON a query builds: MySQL writes `2026-11-30 10:00:00.000000`, SQLite the text it stores. Read
 * as UTC, and written back as `toDatabaseDate` writes it.
 */
export const DbDateText = z.codec(z.string(), z.date(), {
  decode: fromDatabaseDate,
  encode: toDatabaseDate,
});
