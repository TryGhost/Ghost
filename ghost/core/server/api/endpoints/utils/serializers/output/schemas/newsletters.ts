import { newsletters as admin } from './api-contracts/admin';
import { newsletters as content } from './api-contracts/content';
import { enforcedForScoped, holds, IDENTIFYING_FIELDS, type Reader } from './reader';

const withPosts = admin.recordFor(['count.posts']);
const withAllCounts = admin.recordFor(['count.posts', 'count.members', 'count.active_members']);

export function newsletterSchema(reader: Reader) {
  if (reader.api === 'content') {
    return enforcedForScoped(reader, content.record);
  }
  const record = holds(reader, 'post:read_stats') ? withAllCounts : withPosts;
  return enforcedForScoped(reader, record);
}

/** Member counts belong to post stats even when the reader can't read newsletters. */
export function postNewsletterSchema(reader: Reader) {
  if (holds(reader, 'newsletter:read')) {
    return newsletterSchema(reader);
  }
  return admin.record.pick(IDENTIFYING_FIELDS).extend({
    ...(holds(reader, 'post:read_stats') && { count: admin.memberCounts }),
  });
}
