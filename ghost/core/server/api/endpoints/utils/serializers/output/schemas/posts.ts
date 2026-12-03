import type { z } from 'zod';
import { pages as adminPages, posts as adminPosts } from './api-contracts/admin';
import { pages as contentPages, posts as contentPosts } from './api-contracts/content';
import { emailSchema } from './emails';
import { newsletterSchema } from './newsletters';
import { enforcedForScoped, type Reader } from './reader';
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
  const relations =
    api === 'content' ? contentPosts.relationsOf(records) : adminPosts.relationsOf(records);

  return enforcedForScoped(reader, record).extend({
    ...relations,
    ...enforcedForScoped(reader, stats).shape,
  });
}

const records = {
  posts: { content: contentPosts.record, admin: adminPosts.record },
  pages: { content: contentPages.record, admin: adminPages.record },
  previews: { content: contentPosts.previewRecord, admin: adminPosts.previewRecord },
};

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
  return withRelations(reader, 'admin', adminPosts.emailPostRecord);
}
