import { newsletters as adminNewsletters } from './api-contracts/admin';
import { newsletters as contentNewsletters } from './api-contracts/content';
import { enforcedForScoped, type Reader } from './reader';
import { schemaFor, type ScopeGroups } from './scope-groups';

// The Admin API record has `count.posts` but not the member counts, which require
// `post:read_stats`
const records = {
  content: contentNewsletters.record,
  admin: adminNewsletters.recordFor(['count.posts']),
};

/** A newsletter's scope groups. Only the Admin API returns a newsletter's member counts. */
export function newsletterGroups(reader: Reader): ScopeGroups {
  return {
    always: enforcedForScoped(reader, records[reader.api]),
    scopes:
      reader.api === 'admin' ? { 'post:read_stats': { count: adminNewsletters.memberCounts } } : {},
  };
}

export function newsletterSchema(reader: Reader) {
  return schemaFor(reader, newsletterGroups(reader));
}
