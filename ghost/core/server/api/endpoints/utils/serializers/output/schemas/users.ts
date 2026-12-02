import { users } from './api-contracts/admin';
import { authors } from './api-contracts/content';
import type { Reader } from './reader';

/** A staff user as the reader may receive them, with every field an include can add. */
export function userSchema(reader: Reader) {
  return reader.api === 'content'
    ? authors.recordFor(authors.INCLUDES)
    : users.recordFor(users.INCLUDES);
}
