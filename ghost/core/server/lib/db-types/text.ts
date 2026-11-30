import { z } from 'zod';

/**
 * A check, for a schema's `refine`, that text fits a column that holds `bytes` bytes. MySQL sizes
 * a text column in bytes of UTF-8, so a limit on characters lets through text the column can't
 * hold.
 */
export const maxBytes =
  (bytes: number) =>
  (text: string): boolean =>
    Buffer.byteLength(text) <= bytes;

/**
 * Text cut to `length` characters, both when it's read and when it's written. For text that comes
 * from outside Ghost, such as from a browser or Stripe, and that nobody can shorten before Ghost
 * saves it.
 *
 * Characters are counted as Unicode code points, as MySQL's utf8mb4 columns and Ghost's length
 * validation count them. `String.prototype.slice` counts UTF-16 code units instead, and can cut an
 * emoji such as 🙂 in half. A character built from several code points, such as a flag, can still
 * be cut partway through.
 */
export const fitted = (length: number) => {
  const cut = (text: string) => Array.from(text).slice(0, length).join('');
  return z.codec(z.string(), z.string(), { decode: cut, encode: cut });
};
