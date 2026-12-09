import { z } from 'zod';
import { camelKeys, snakeKeys } from '#support/objects';
import { DbMetafield } from './schema';
import { Definition } from './models';

// DbMetafield reads the type and its settings against each other, so both pass through as they
// are, and camelKeys keeps their types without a cast. A resource that stores no member level has
// no column for it, so the row has no key and the definition grants members nothing of its own.
export const metafieldCodec = z.codec(DbMetafield.asStored, Definition, {
  decode: ({ member_access: memberAccess, ...row }) => ({
    ...camelKeys(row),
    access: memberAccess === undefined ? {} : { member: memberAccess },
  }),
  encode: ({ access, ...field }) => ({
    ...snakeKeys(field),
    ...(access.member === undefined ? {} : { member_access: access.member }),
  }),
});

/**
 * The same codec, except that a field whose stored settings can't be read is read with its type's
 * default settings.
 */
export const metafieldCodecWithDefaults = z.codec(DbMetafield.withDefaults, Definition, {
  decode: ({ member_access: memberAccess, ...row }) => ({
    ...camelKeys(row),
    access: memberAccess === undefined ? {} : { member: memberAccess },
  }),
  encode: ({ access, ...field }) => ({
    ...snakeKeys(field),
    ...(access.member === undefined ? {} : { member_access: access.member }),
  }),
});
