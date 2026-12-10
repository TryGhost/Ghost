import _ from 'lodash';
import { z } from 'zod';
import { pages as adminPages, posts as adminPosts } from './api-contracts/admin';
import { pages as contentPages, posts as contentPosts } from './api-contracts/content';
import { emailGroups } from './emails';
import { newsletterGroups } from './newsletters';
import { enforcedForScoped, reads, type Reader } from './reader';
import { asPostRelation, schemaFor, type ScopeGroups } from './scope-groups';
import { tagGroups } from './tags';
import { postTierGroups } from './tiers';
import { userGroups } from './users';

/**
 * Returns a post revision with its author. The author follows the same scope rules as a post's
 * author, but never has `url`.
 */
function revisionSchema(reader: Reader): z.ZodObject {
  const user = userGroups(reader);
  const { author } = adminPosts.revisionRelationFields({ author: user.always });
  const authorGroups = asPostRelation({ always: author, scopes: user.scopes }, 'user:read');
  // Report-only for an unlimited reader, like the post. The author stays enforced.
  const revision = enforcedForScoped(reader, adminPosts.revisionRecord);

  return revision.extend({ author: schemaFor(reader, authorGroups) });
}

/** Returns the post's relations for `api`, each with the fields the reader's scopes unlock. */
function relationsFor(reader: Reader, api: Reader['api']): Record<string, z.ZodType> {
  const related = {
    author: asPostRelation(userGroups(reader), 'user:read'),
    tag: asPostRelation(tagGroups(reader), 'tag:read'),
    tier: asPostRelation(postTierGroups(reader), 'product:read'),
    newsletter: asPostRelation(newsletterGroups(reader), 'newsletter:read'),
    email: emailGroups(reader),
  };
  const records = {
    ..._.mapValues(related, (groups) => schemaFor(reader, groups)),
    revision: revisionSchema(reader),
  };

  return api === 'content'
    ? contentPosts.relationFields(records)
    : adminPosts.relationFields(records);
}

/** The parts of the contracts that a post, page or preview schema is built from. */
type PostContract = {
  /** The API whose relations and stats are added to `record`. */
  api: Reader['api'];
  record: z.ZodObject;
  /** `email_segment`, which only an Admin API post has. It is not in `record`. */
  emailSegment?: z.ZodObject;
};

/**
 * Returns the post's fields, grouped by the scope that unlocks them. The post's own fields and its
 * relations are in `always`, and `relationsFor` decides which fields of each relation the reader
 * receives. Member stats require `post:read_stats` and `emailSegment` requires `email:read`.
 */
function postGroups(reader: Reader, { api, record, emailSegment }: PostContract): ScopeGroups {
  const fields = enforcedForScoped(reader, record);
  const relations = relationsFor(reader, api);
  const stats = enforcedForScoped(
    reader,
    api === 'content' ? contentPosts.stats : adminPosts.stats,
  );

  return {
    always: fields.extend(relations),
    scopes: {
      'post:read_stats': stats.shape,
      ...(emailSegment && { 'email:read': emailSegment.shape }),
    },
  };
}

const POSTS: Record<Reader['api'], PostContract> = {
  content: { api: 'content', record: contentPosts.record },
  admin: {
    api: 'admin',
    record: adminPosts.recordWithoutEmailSegment,
    emailSegment: adminPosts.emailSegment,
  },
};

const PAGES: Record<Reader['api'], PostContract> = {
  content: { api: 'content', record: contentPages.record },
  admin: { api: 'admin', record: adminPages.record },
};

// A preview is shown on the site, so it uses the Content API's relations and stats
const PREVIEW: PostContract = { api: 'content', record: contentPosts.previewRecord };

// What a write gives of the post or page it wrote: enough to write to it again, and where the
// site shows it
const WRITTEN = { id: true, updated_at: true, url: true } as const;

/** A post or page a route gave the reader, or the little a write gives a reader that can't read it. */
function readOrWritten(reader: Reader, contract: PostContract): z.ZodObject {
  const whole = schemaFor(reader, postGroups(reader, contract));

  return reads(reader, 'post') ? whole : whole.pick(WRITTEN);
}

export function postSchema(reader: Reader) {
  return readOrWritten(reader, POSTS[reader.api]);
}

export function pageSchema(reader: Reader) {
  return readOrWritten(reader, PAGES[reader.api]);
}

export function previewSchema(reader: Reader) {
  return schemaFor(reader, postGroups(reader, PREVIEW));
}

/** An email post is the web version of an emailed post, so it uses the Content API post. */
export function emailPostSchema(reader: Reader) {
  return schemaFor(reader, postGroups(reader, POSTS.content));
}
