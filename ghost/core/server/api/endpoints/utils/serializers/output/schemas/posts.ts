import { z } from 'zod';
import type { Capability } from '../../../../../../auth/policy/capabilities';
import { pages as adminPages, posts as adminPosts } from './api-contracts/admin';
import { pages as contentPages, posts as contentPosts } from './api-contracts/content';
import { emailGroups } from './emails';
import { newsletterGroups } from './newsletters';
import { enforcedForScoped, type Reader } from './reader';
import { heldByPost, keysOpening, withScopes, type Groups } from './scope-groups';
import { tagGroups } from './tags';
import { postTierGroups } from './tiers';
import { userGroups } from './users';

/**
 * The record each relation of a post is read as, by the relation's name, as the contracts'
 * `relationsOf` attach them.
 */
export const POST_RELATIONS = {
  authors: 'author',
  primary_author: 'author',
  tags: 'tag',
  primary_tag: 'tag',
  tiers: 'tier',
  newsletter: 'newsletter',
  email: 'email',
  post_revisions: 'revision',
} as const;

type Related = (typeof POST_RELATIONS)[keyof typeof POST_RELATIONS];

/**
 * A post's revision in groups, with its author as a post holds a user. The author's groups sit
 * under `author`, so each key opens as much of the author on a revision as on the post.
 */
function revisionGroups(reader: Reader): Groups {
  const users = userGroups(reader);
  const { author } = adminPosts.revisionRelationsOf({ author: users.own });
  const held = heldByPost({ ...users, own: author }, 'user:read');

  return {
    // Report-only like the post for a reader with unlimited scopes, while the user under it stays
    // enforced
    own: enforcedForScoped(reader, adminPosts.revisionRecord).extend({ author: held.own }),
    scopes: Object.fromEntries(
      Object.entries(held.scopes).map(([key, fields]) => [key, { author: z.strictObject(fields) }]),
    ),
  };
}

/** The resources a post holds, in groups, by the record each relation is read as. */
function relatedGroups(reader: Reader): Record<Related, Groups> {
  return {
    author: heldByPost(userGroups(reader), 'user:read'),
    tag: heldByPost(tagGroups(reader), 'tag:read'),
    tier: heldByPost(postTierGroups(reader), 'product:read'),
    newsletter: heldByPost(newsletterGroups(reader), 'newsletter:read'),
    email: emailGroups(reader),
    revision: revisionGroups(reader),
  };
}

/** The resources a post holds, each read as the record the reader may receive. */
function relationsFor(reader: Reader, api: Reader['api']): Record<string, z.ZodType> {
  const related = relatedGroups(reader);
  const records = {
    author: withScopes(reader, related.author),
    tag: withScopes(reader, related.tag),
    tier: withScopes(reader, related.tier),
    newsletter: withScopes(reader, related.newsletter),
    email: withScopes(reader, related.email),
    revision: withScopes(reader, related.revision),
  };

  return api === 'content' ? contentPosts.relationsOf(records) : adminPosts.relationsOf(records);
}

/**
 * A post's own record. The Admin API's posts give `emailSegment`, the filter of members the
 * post's email went to, apart from the record, so that `email:read` can add it.
 */
interface PostRecord {
  record: z.ZodObject;
  emailSegment?: z.ZodObject;
}

/**
 * A post in groups. Each resource it holds comes with it, as `relationsFor` gives it, and its
 * member stats and the filter of members its email went to need scopes of their own.
 */
function postGroups(
  reader: Reader,
  api: Reader['api'],
  { record, emailSegment }: PostRecord,
): Groups {
  const stats = api === 'content' ? contentPosts.stats : adminPosts.stats;

  return {
    own: enforcedForScoped(reader, record).extend(relationsFor(reader, api)),
    scopes: {
      'post:read_stats': enforcedForScoped(reader, stats).shape,
      ...(emailSegment && { 'email:read': emailSegment.shape }),
    },
  };
}

const { withoutEmailSegment, emailSegment } = adminPosts;

const records = {
  posts: {
    content: { record: contentPosts.record },
    admin: { record: withoutEmailSegment.record, emailSegment },
  },
  pages: { content: { record: contentPages.record }, admin: { record: adminPages.record } },
  previews: {
    content: { record: contentPosts.previewRecord },
    admin: { record: withoutEmailSegment.previewRecord, emailSegment },
  },
};

const emailPostRecord = { record: withoutEmailSegment.emailPostRecord, emailSegment };

/** A post as the reader may receive it. */
export function postSchema(reader: Reader) {
  return withScopes(reader, postGroups(reader, reader.api, records.posts[reader.api]));
}

/** A page as the reader may receive it. */
export function pageSchema(reader: Reader) {
  return withScopes(reader, postGroups(reader, reader.api, records.pages[reader.api]));
}

/** A post or page previewed on the site. */
export function previewSchema(reader: Reader) {
  return withScopes(reader, postGroups(reader, reader.api, records.previews[reader.api]));
}

/** A post sent as an email, as its web version shows it. It takes the Admin API's shape. */
export function emailPostSchema(reader: Reader) {
  return withScopes(reader, postGroups(reader, 'admin', emailPostRecord));
}

// A reader holding no scopes: its groups name the fields a scope list can receive, which leave out
// what no scope opens, such as a tier's Stripe price IDs
const SCOPED: Reader = { api: 'admin', scopes: new Set() };

/**
 * The sets of scope keys that open a path on an Admin API post, such as `tags.description`, as
 * `keysOpening` gives them. A path into a resource the post holds is answered from that
 * resource's groups.
 */
export function keysOpeningPost(path: string): Capability[][] {
  const [name = '', ...rest] = path.split('.');

  return Object.hasOwn(POST_RELATIONS, name)
    ? keysOpening(relatedGroups(SCOPED)[POST_RELATIONS[name as keyof typeof POST_RELATIONS]], rest)
    : keysOpening(postGroups(SCOPED, 'admin', records.posts.admin), [name, ...rest]);
}
