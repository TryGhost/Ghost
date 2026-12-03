import { users } from './api-contracts/admin';
import { authors } from './api-contracts/content';
import type { Reader } from './reader';

// With every field an include can add, as a response may hold any of them
const records = {
  content: authors.recordFor(authors.INCLUDES),
  admin: users.recordFor(users.INCLUDES),
};

/**
 * A staff user as the reader may receive them. An app never receives a staff user's private
 * details, so it reads users as the Content API does.
 */
export function userSchema(reader: Reader) {
  return reader.kind === 'app' ? records.content : records[reader.api];
}
