import { newsletters as adminNewsletters } from './api-contracts/admin';
import { newsletters as contentNewsletters } from './api-contracts/content';
import { enforcedForScoped, type Reader } from './reader';
import { schemaFor, type ScopeGroups } from './scope-groups';

// With every field an include can add, as a response may hold any of them, apart from the member
// counts, which are stats about members
const records = {
  content: contentNewsletters.record,
  admin: adminNewsletters.recordFor(['count.posts']),
};

/** A newsletter in groups. Only the Admin API counts a newsletter's members. */
export function newsletterGroups(reader: Reader): ScopeGroups {
  return {
    always: enforcedForScoped(reader, records[reader.api]),
    scopes:
      reader.api === 'admin' ? { 'post:read_stats': { count: adminNewsletters.memberCounts } } : {},
  };
}

/** A newsletter as the reader may receive it. */
export function newsletterSchema(reader: Reader) {
  return schemaFor(reader, newsletterGroups(reader));
}
