import _ from 'lodash';
import { z } from 'zod';
import { pages as adminPages, posts as adminPosts } from './api-contracts/admin';
import { pages as contentPages, posts as contentPosts } from './api-contracts/content';
import { emailGroups } from './emails';
import { newsletterGroups } from './newsletters';
import { enforcedForScoped, type Reader } from './reader';
import { asPostRelation, schemaFor, type ScopeGroups } from './scope-groups';
import { tagGroups } from './tags';
import { postTierGroups } from './tiers';
import { userGroups } from './users';

/**
 * A post's revision in groups, with its author as a post holds a user. The author's groups sit
 * under `author`, so each key opens as much of the author on a revision as on the post.
 */
function revisionGroups(reader: Reader): ScopeGroups {
  const user = userGroups(reader);
  const { author: authorRecord } = adminPosts.revisionRelationFields({ author: user.always });
  const author = asPostRelation({ always: authorRecord, scopes: user.scopes }, 'user:read');
  // Report-only like the post for a reader with unlimited scopes, while the user under it stays
  // enforced
  const revision = enforcedForScoped(reader, adminPosts.revisionRecord);

  return {
    always: revision.extend({ author: author.always }),
    scopes: _.mapValues(author.scopes, (fields) => ({ author: z.strictObject(fields) })),
  };
}

/** The resources a post holds, each read as the record the reader may receive. */
function relationsFor(reader: Reader, api: Reader['api']): Record<string, z.ZodType> {
  const related = {
    author: asPostRelation(userGroups(reader), 'user:read'),
    tag: asPostRelation(tagGroups(reader), 'tag:read'),
    tier: asPostRelation(postTierGroups(reader), 'product:read'),
    newsletter: asPostRelation(newsletterGroups(reader), 'newsletter:read'),
    email: emailGroups(reader),
    revision: revisionGroups(reader),
  };
  const records = _.mapValues(related, (groups) => schemaFor(reader, groups));

  return api === 'content'
    ? contentPosts.relationFields(records)
    : adminPosts.relationFields(records);
}

/**
 * A post's own record, and the API whose relations and stats it takes. The Admin API's posts give
 * `emailSegment`, the filter of members the post's email went to, apart from the record, so that
 * `email:read` can add it.
 */
type PostContract = {
  api: Reader['api'];
  record: z.ZodObject;
  emailSegment?: z.ZodObject;
};

/**
 * A post in groups. Each resource it holds comes with it, as `relationsFor` gives it, and its
 * member stats and the filter of members its email went to need scopes of their own.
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

// Previews are shown on the site, so they take the Content API's shape
const PREVIEW: PostContract = { api: 'content', record: contentPosts.previewRecord };

/** A post as the reader may receive it. */
export function postSchema(reader: Reader) {
  return schemaFor(reader, postGroups(reader, POSTS[reader.api]));
}

/** A page as the reader may receive it. */
export function pageSchema(reader: Reader) {
  return schemaFor(reader, postGroups(reader, PAGES[reader.api]));
}

/** A post or page previewed on the site. */
export function previewSchema(reader: Reader) {
  return schemaFor(reader, postGroups(reader, PREVIEW));
}

/** A post sent as an email, as its web version shows it: the Content API's post. */
export function emailPostSchema(reader: Reader) {
  return schemaFor(reader, postGroups(reader, POSTS.content));
}
