import { z } from 'zod';
import * as contentPosts from '../content/posts';
import * as tiers from '../content/tiers';
import { browseResponse, datetime, id, resourceResponse } from '../response';
import * as emails from './emails';
import * as newsletters from './newsletters';
import * as tags from './tags';
import * as users from './users';

export const INCLUDES = [
  'tags',
  'authors',
  'authors.roles',
  'email',
  'tiers',
  'newsletter',
  'count.conversions',
  'count.signups',
  'count.paid_conversions',
  'count.clicks',
  'sentiment',
  'count.positive_feedback',
  'count.negative_feedback',
  'post_revisions',
  'post_revisions.author',
] as const;

/** The includes Ghost applies to a request that has no `include`. */
export const DEFAULT_INCLUDES = [
  'tags',
  'authors',
  'authors.roles',
  'email',
  'tiers',
  'newsletter',
  'count.clicks',
] as const;

export const FORMATS = ['html', 'plaintext', 'mobiledoc', 'lexical'] as const;

/** The member filter that selected who received the post's email. */
export const emailSegment = z.strictObject({ email_segment: z.string() });

/**
 * The Admin API post without its relations and without `email_segment`, so a response can leave
 * `email_segment` out. It is the Content API post plus the source formats, `status` and
 * `email_only`, without the member-specific `access` and `comments`.
 */
export const recordWithoutEmailSegment = contentPosts.record
  .omit({ access: true, comments: true })
  .extend({
    created_at: datetime,
    updated_at: datetime.nullable(),
    published_at: datetime.nullable(),
    mobiledoc: z.string().nullable().optional(),
    lexical: z.string().nullable().optional(),
    status: contentPosts.status,
    email_only: z.boolean(),
  });

/** The Admin API post, without its relations. */
export const record = recordWithoutEmailSegment.extend(emailSegment.shape);

const count = z.number().int().nonnegative();

const counts = z.strictObject({
  clicks: count,
  signups: count,
  paid_conversions: count,
  conversions: count,
  positive_feedback: count,
  negative_feedback: count,
});

/** A post's member stats: the counts the request includes, and its feedback score. */
export const stats = z.strictObject({
  count: counts.partial(),
  sentiment: contentPosts.stats.shape.sentiment,
});

/** A saved version of a post's content, as listed in the editor's history. */
export const revisionRecord = z.strictObject({
  id,
  post_id: id,
  lexical: z.string().nullable(),
  created_at_ts: z.number().int(),
  created_at: datetime,
  title: z.string().nullable(),
  post_status: contentPosts.status.nullable(),
  reason: z.string().nullable(),
  feature_image: z.string().nullable(),
  feature_image_alt: z.string().nullable(),
  feature_image_caption: z.string().nullable(),
  custom_excerpt: z.string().nullable(),
});

/**
 * Returns a revision's relation fields. Its author is the given user record without `url`, which
 * only the users serialiser adds.
 */
export const revisionRelationFields = <Author extends z.ZodObject>(records: {
  author: Author;
}) => ({
  author: records.author.omit({ url: true }),
});

/**
 * Returns a post's relation fields, such as `tags` and `primary_tag`, using the given record for
 * each kind of related record. A revision's `author` is not added here. The caller adds it to the
 * revision record with `revisionRelationFields`.
 */
export const relationFields = <
  Author extends z.ZodType,
  Tag extends z.ZodType,
  Tier extends z.ZodType,
  Newsletter extends z.ZodType,
  Email extends z.ZodType,
  Revision extends z.ZodType,
>(records: {
  author: Author;
  tag: Tag;
  tier: Tier;
  newsletter: Newsletter;
  email: Email;
  revision: Revision;
}) => ({
  ...contentPosts.relationFields(records),
  newsletter: records.newsletter.nullable(),
  email: records.email.nullable(),
  post_revisions: z.array(records.revision),
});

/** The fields the given `include` adds to a post or page. */
export const includedFields = (include: readonly string[]) => {
  const relations = relationFields({
    author: users.recordFor(include.includes('authors.roles') ? ['roles'] : []),
    tag: tags.record,
    tier: tiers.postTierRecord,
    newsletter: newsletters.record,
    email: emails.record,
    revision: include.includes('post_revisions.author')
      ? revisionRecord.extend(revisionRelationFields({ author: users.record }))
      : revisionRecord,
  });
  // Including any count also returns both feedback counts
  const counted = include.flatMap((name) =>
    name.startsWith('count.') ? [name.slice(6), 'positive_feedback', 'negative_feedback'] : [],
  );

  return {
    ...contentPosts.includedFields(include, relations),
    ...(include.includes('newsletter') && { newsletter: relations.newsletter }),
    ...(include.includes('email') && { email: relations.email }),
    ...(include.some((name) => name.startsWith('post_revisions')) && {
      post_revisions: relations.post_revisions,
    }),
    ...(counted.length && {
      count: counts.pick(
        Object.fromEntries(counted.map((name) => [name, true])) as {
          [Name in keyof typeof counts.shape]?: true;
        },
      ),
    }),
  };
};

/** The post record returned for the given `include`. */
export const recordFor = (include: readonly string[]) => record.extend(includedFields(include));

const responsesOf = <Item extends z.ZodType>(item: Item) => ({
  browse: browseResponse('posts', item),
  read: resourceResponse('posts', item),
  add: resourceResponse('posts', item),
  edit: resourceResponse('posts', item),
  copy: resourceResponse('posts', item),
});

export const responses = responsesOf(recordFor(DEFAULT_INCLUDES));

/** The response schemas for a request's parsed options. */
export const responsesFor = (request: { include?: readonly string[] }) =>
  responsesOf(recordFor(request.include ?? DEFAULT_INCLUDES));

export type AdminPostRecord = z.output<typeof record>;
export type AdminPostsBrowseResponse = z.output<typeof responses.browse>;
/** The body of a `read`, `add`, `edit` or `copy` response. */
export type AdminPostResponse = z.output<typeof responses.read>;

/** What a bulk edit of posts or pages did: how many it applied to, and how many it failed on. */
export const bulkEditRecord = z.strictObject({
  meta: z.strictObject({ stats: z.strictObject({ successful: count, unsuccessful: count }) }),
});
