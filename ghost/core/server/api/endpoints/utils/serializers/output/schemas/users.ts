import { users } from './api-contracts/admin';
import { authors } from './api-contracts/content';
import type { Reader } from './reader';
import { schemaFor, type ScopeGroups } from './scope-groups';

// With every field an include can add, as a response may hold any of them
const records = {
  content: authors.recordFor(authors.INCLUDES),
  admin: users.recordFor(users.INCLUDES),
};

// A staff user's private details: the Admin API's user beyond the public author record
const privateDetails = Object.fromEntries(
  Object.entries(records.admin.shape).filter(([key]) => !Object.hasOwn(records.content.shape, key)),
);

/**
 * A staff user in groups: the public author record the Content API returns, and their private
 * details with `user:read_private`, which only the Admin API returns.
 */
export function userGroups(reader: Reader): ScopeGroups {
  return {
    always: records.content,
    scopes: reader.api === 'admin' ? { 'user:read_private': privateDetails } : {},
  };
}

/** A staff user as the reader may receive them. */
export function userSchema(reader: Reader) {
  return schemaFor(reader, userGroups(reader));
}
