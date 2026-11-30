import { z } from 'zod';
import { truncateCharacters } from '../truncate-characters';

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
 */
export const fitted = (length: number) =>
  z.codec(z.string(), z.string(), {
    decode: (text) => truncateCharacters(text, length),
    encode: (text) => truncateCharacters(text, length),
  });
