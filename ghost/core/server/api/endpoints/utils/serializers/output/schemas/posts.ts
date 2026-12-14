import { pages as adminPages, posts as adminPosts } from './api-contracts/admin';
import { pages as contentPages, posts as contentPosts } from './api-contracts/content';
import { emailSchema } from './emails';
import { postNewsletterSchema } from './newsletters';
import { enforcedForScoped, holds, IDENTIFYING_FIELDS, reads, type Reader } from './reader';
import { tagSchema } from './tags';
import { postTierSchema } from './tiers';
import { userSchema } from './users';

const WRITTEN = { id: true, updated_at: true, url: true } as const;

/** A related record needs its own read scope, even when the reader can browse it. */
function relationsFor(reader: Reader) {
  const user = userSchema(reader);
  const tag = tagSchema(reader);
  const tier = postTierSchema(reader);
  return {
    author: holds(reader, 'user:read') ? user : user.pick(IDENTIFYING_FIELDS),
    tag: holds(reader, 'tag:read') ? tag : tag.pick(IDENTIFYING_FIELDS),
    tier: holds(reader, 'product:read') ? tier : tier.pick(IDENTIFYING_FIELDS),
  };
}

/** Posts and pages share relations and stats. Previews and emailed posts use the site format. */
export function postSchemas(reader: Reader) {
  const related = relationsFor(reader);
  const stats = holds(reader, 'post:read_stats');
  const siteFields = {
    ...contentPosts.relationFields(related),
    ...(stats && enforcedForScoped(reader, contentPosts.stats).shape),
  };
  const previews = enforcedForScoped(reader, contentPosts.previewRecord).extend(siteFields);
  const emailPosts = enforcedForScoped(reader, contentPosts.record).extend(siteFields);

  if (!reads(reader, 'post')) {
    const written =
      reader.api === 'admin' ? adminPosts.record.pick(WRITTEN) : contentPosts.record.pick(WRITTEN);
    return { posts: written, pages: written, previews, emailPosts };
  }
  if (reader.api === 'content') {
    const pages = enforcedForScoped(reader, contentPages.record).extend(siteFields);
    return { posts: emailPosts, pages, previews, emailPosts };
  }

  // A revision's author follows the same rules as the post's, but never has a URL.
  const revision = enforcedForScoped(reader, adminPosts.revisionRecord).extend(
    holds(reader, 'user:read')
      ? adminPosts.revisionRelationFields(related)
      : { author: related.author },
  );
  const adminFields = {
    ...adminPosts.relationFields({
      ...related,
      newsletter: postNewsletterSchema(reader),
      email: emailSchema(reader),
      revision,
    }),
    ...(stats && enforcedForScoped(reader, adminPosts.stats).shape),
  };
  const post = holds(reader, 'email:read')
    ? adminPosts.record
    : adminPosts.recordWithoutEmailSegment;
  return {
    posts: enforcedForScoped(reader, post).extend(adminFields),
    pages: enforcedForScoped(reader, adminPages.record).extend(adminFields),
    previews,
    emailPosts,
  };
}
