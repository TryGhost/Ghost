import { z } from 'zod';

/**
 * A boolean column, whichever engine handed it back.
 *
 * A boolean column can come back as 0 or 1 or as a boolean, depending on the engine and
 * the driver's settings. Every read normalises so nothing downstream has to know which
 * form it got, and so a falsy check never has to reason about the number zero.
 *
 * Encoding leaves the value alone: a boolean column takes a boolean, and takes the 0 or 1
 * it gave us just as happily.
 */
export const DbBoolean = z.codec(z.union([z.boolean(), z.number()]), z.boolean(), {
  decode: (stored) => Boolean(stored),
  encode: (value) => value,
});
