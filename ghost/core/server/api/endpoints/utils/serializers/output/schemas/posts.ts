import type { z } from 'zod';
import { pages as adminPages, posts as adminPosts } from './api-contracts/admin';
import { pages as contentPages, posts as contentPosts } from './api-contracts/content';
import { emailSchema } from './emails';
import { newsletterSchema } from './newsletters';
import { enforcedForScoped, holds, type Reader } from './reader';
import { tagSchema } from './tags';
import { postTierSchema } from './tiers';
import { userSchema } from './users';

/** The record with the stats and resources a post holds, each as the reader may receive it. */
function withRelations(reader: Reader, api: Reader['api'], { record, emailSegment }: OwnRecord) {
  const stats = api === 'content' ? contentPosts.stats : adminPosts.stats;
  const records = {
    author: userSchema(reader),
    tag: tagSchema(reader),
    tier: postTierSchema(reader),
    newsletter: newsletterSchema(reader),
    email: emailSchema(reader),
    // Report-only like the post for a reader with unlimited scopes, while the user under it stays
    // enforced
    revision: enforcedForScoped(reader, adminPosts.revisionRecord),
  };
  const relations: Record<string, z.ZodType> =
    api === 'content' ? contentPosts.relationsOf(records) : adminPosts.relationsOf(records);
  const { tags, primary_tag: primaryTag, tiers, newsletter, email, ...rest } = relations;
  const readsStats = holds(reader, 'post:read_stats');

  return enforcedForScoped(reader, record).extend({
    ...rest,
    ...(holds(reader, 'tag:browse') && { tags, primary_tag: primaryTag }),
    ...(holds(reader, 'product:browse') && { tiers }),
    ...(newsletter && holds(reader, 'newsletter:browse') && { newsletter }),
    ...(email && readsStats && { email }),
    ...(emailSegment && holds(reader, 'email:read') && { email_segment: emailSegment }),
    ...(readsStats && enforcedForScoped(reader, stats).shape),
  });
}

interface OwnRecord {
  record: z.ZodObject;
  emailSegment?: z.ZodType;
}

/**
 * A post's own record, apart from its `email_segment`. The segment is the filter of members the
 * post's email went to, so `withRelations` adds it back as a scope condition.
 */
function ownRecord(record: z.ZodObject): OwnRecord {
  const { email_segment: emailSegment } = record.shape;

  return emailSegment ? { record: record.omit({ email_segment: true }), emailSegment } : { record };
}

const records = {
  posts: { content: ownRecord(contentPosts.record), admin: ownRecord(adminPosts.record) },
  pages: { content: ownRecord(contentPages.record), admin: ownRecord(adminPages.record) },
  previews: {
    content: ownRecord(contentPosts.previewRecord),
    admin: ownRecord(adminPosts.previewRecord),
  },
};

const emailPostRecord = ownRecord(adminPosts.emailPostRecord);

/** A post as the reader may receive it. */
export function postSchema(reader: Reader) {
  return withRelations(reader, reader.api, records.posts[reader.api]);
}

/** A page as the reader may receive it. */
export function pageSchema(reader: Reader) {
  return withRelations(reader, reader.api, records.pages[reader.api]);
}

/** A post or page previewed on the site. */
export function previewSchema(reader: Reader) {
  return withRelations(reader, reader.api, records.previews[reader.api]);
}

/** A post sent as an email, as its web version shows it. It takes the Admin API's shape. */
export function emailPostSchema(reader: Reader) {
  return withRelations(reader, 'admin', emailPostRecord);
}
