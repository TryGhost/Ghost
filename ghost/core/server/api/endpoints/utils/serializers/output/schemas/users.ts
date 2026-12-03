import { users } from './api-contracts/admin';
import { authors } from './api-contracts/content';
import { holds, type Reader } from './reader';

// With every field an include can add, as a response may hold any of them
const records = {
  content: authors.recordFor(authors.INCLUDES),
  admin: users.recordFor(users.INCLUDES),
};

/**
 * A staff user as the reader may receive them. A staff user's private details need
 * `user:read_private`, so any other reader receives the public author record the Content API
 * returns.
 */
export function userSchema(reader: Reader) {
  return reader.api === 'admin' && holds(reader, 'user:read_private')
    ? records.admin
    : records.content;
}
