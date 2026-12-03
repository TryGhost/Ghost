import { newsletters as adminNewsletters } from './api-contracts/admin';
import { newsletters as contentNewsletters } from './api-contracts/content';
import { enforcedForScoped, holds, type Reader } from './reader';

// With every field an include can add, as a response may hold any of them. A newsletter's member
// counts are stats about members, so a reader without `post:read_stats` reads it without them.
const records = {
  content: { withStats: contentNewsletters.record, withoutStats: contentNewsletters.record },
  admin: {
    withStats: adminNewsletters.recordFor(adminNewsletters.INCLUDES),
    withoutStats: adminNewsletters.recordFor(['count.posts']),
  },
};

/** A newsletter as the reader may receive it. */
export function newsletterSchema(reader: Reader) {
  const record =
    records[reader.api][holds(reader, 'post:read_stats') ? 'withStats' : 'withoutStats'];

  return enforcedForScoped(reader, record);
}
