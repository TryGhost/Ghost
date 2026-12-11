import { users } from './api-contracts/admin';
import { authors } from './api-contracts/content';
import type { Reader } from './reader';
import { schemaFor, type ScopeGroups } from './scope-groups';

// Each record has every field an `include` can add, because a response may contain any of them
const records = {
  content: authors.recordFor(authors.INCLUDES),
  admin: users.recordFor(users.INCLUDES),
};

// A staff user's private details: the Admin API user's fields that the public author record
// doesn't have
const privateDetails = Object.fromEntries(
  Object.entries(records.admin.shape).filter(([key]) => !Object.hasOwn(records.content.shape, key)),
);

/**
 * A staff user's scope groups. Every reader receives the Content API's public author record. The
 * private details require `user:read_private`, and only the Admin API returns them.
 */
export function userGroups(reader: Reader): ScopeGroups {
  return {
    always: records.content,
    scopes: reader.api === 'admin' ? { 'user:read_private': privateDetails } : {},
  };
}

export function userSchema(reader: Reader) {
  return schemaFor(reader, userGroups(reader));
}
