/** The earliest of the given dates, or `null` if there are none. */
export const dateMin = (...dates: readonly (Date | null)[]): Date | null =>
  dates.reduce<Date | null>((min, date) => (date && (!min || date < min) ? date : min), null);
