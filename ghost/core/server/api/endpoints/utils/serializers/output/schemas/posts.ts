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
function withRelations(reader: Reader, api: Reader['api'], record: z.ZodObject) {
  const stats = api === 'content' ? contentPosts.stats : adminPosts.stats;
  const records = {
    author: userSchema(reader),
    tag: tagSchema(reader),
    tier: postTierSchema(reader),
    newsletter: newsletterSchema(reader),
    email: emailSchema(reader),
    // Report-only for staff like the post, while the user record under it stays enforced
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
    ...(readsStats && enforcedForScoped(reader, stats).shape),
  });
}

/** A post's own record for each reader. An app never receives who an email went to, or its subject. */
const records = {
  posts: {
    content: contentPosts.record,
    admin: adminPosts.record,
    app: adminPosts.record.omit({ email_segment: true, email_subject: true }),
  },
  pages: { content: contentPages.record, admin: adminPages.record, app: adminPages.record },
  previews: {
    content: contentPosts.previewRecord,
    admin: adminPosts.previewRecord,
    app: adminPosts.previewRecord.omit({ email_segment: true, email_subject: true }),
  },
  emailPosts: {
    content: adminPosts.emailPostRecord,
    admin: adminPosts.emailPostRecord,
    app: adminPosts.emailPostRecord.omit({ email_segment: true, email_subject: true }),
  },
};

const recordOf = (reader: Reader, resource: keyof typeof records) =>
  records[resource][reader.kind === 'app' ? 'app' : reader.api];

/** A post as the reader may receive it. */
export function postSchema(reader: Reader) {
  return withRelations(reader, reader.api, recordOf(reader, 'posts'));
}

/** A page as the reader may receive it. */
export function pageSchema(reader: Reader) {
  return withRelations(reader, reader.api, recordOf(reader, 'pages'));
}

/** A post or page previewed on the site. */
export function previewSchema(reader: Reader) {
  return withRelations(reader, reader.api, recordOf(reader, 'previews'));
}

/** A post sent as an email, as its web version shows it. It takes the Admin API's shape. */
export function emailPostSchema(reader: Reader) {
  return withRelations(reader, 'admin', recordOf(reader, 'emailPosts'));
}
