import type { ReadonlyDeep } from 'type-fest';

/** The earliest of the given dates, or `null` if there are none. */
export const dateMin = (...dates: ReadonlyDeep<(Date | null)[]>): Date | null =>
  dates.reduce<Date | null>((min, date) => (date && (!min || date < min) ? date : min), null);
