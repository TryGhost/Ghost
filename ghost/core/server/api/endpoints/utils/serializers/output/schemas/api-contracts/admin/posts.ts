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

/** What a request without `include` includes. */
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

const status = z.enum(['draft', 'published', 'scheduled', 'sent']);

/** The filter of members a post's email went to. */
export const emailSegment = z.strictObject({ email_segment: z.string() });

const recordWithoutSegment = contentPosts.record.omit({ access: true, comments: true }).extend({
  created_at: datetime,
  updated_at: datetime.nullable(),
  published_at: datetime.nullable(),
  mobiledoc: z.string().nullable().optional(),
  lexical: z.string().nullable().optional(),
  status,
  email_only: z.boolean(),
});

/**
 * The post records without `emailSegment`, so a reader can receive a post apart from who its
 * email went to. Each full record is its merge with `emailSegment`.
 */
export const withoutEmailSegment = {
  /**
   * A post as the Admin API returns it, without the resources it holds: the Content API's post
   * with its source formats, status and email settings, and without a member's access to it.
   */
  record: recordWithoutSegment,
  /** A post or page previewed as it will be published, with its type. */
  previewRecord: recordWithoutSegment.extend({
    type: z.enum(['post', 'page']),
    show_title_and_feature_image: z.boolean().optional(),
  }),
  /** A post sent as an email, as its web version shows it to the member reading it. */
  emailPostRecord: recordWithoutSegment.extend({ access: contentPosts.record.shape.access }),
};

/** A post as the Admin API returns it, without the resources it holds. */
export const record = withoutEmailSegment.record.extend(emailSegment.shape);

const count = z.number().int().nonnegative();

const counts = z.strictObject({
  clicks: count,
  signups: count,
  paid_conversions: count,
  conversions: count,
  positive_feedback: count,
  negative_feedback: count,
});

/** What members did with a post: the counts asked for, and its feedback score. */
export const stats = z.strictObject({
  count: counts.partial(),
  sentiment: contentPosts.stats.shape.sentiment,
});

/** A saved version of a post's content, as the editor's history lists it. */
export const revisionRecord = z.strictObject({
  id,
  post_id: id,
  lexical: z.string().nullable(),
  created_at_ts: z.number().int(),
  created_at: datetime,
  title: z.string().nullable(),
  post_status: status.nullable(),
  reason: z.string().nullable(),
  feature_image: z.string().nullable(),
  feature_image_alt: z.string().nullable(),
  feature_image_caption: z.string().nullable(),
  custom_excerpt: z.string().nullable(),
});

/**
 * The resources a revision holds: its author, read as the stored user, without the URL the users
 * serialiser adds.
 */
export const revisionRelationsOf = <Author extends z.ZodObject>(records: { author: Author }) => ({
  author: records.author.omit({ url: true }),
});

/**
 * The resources a post holds, each read as the given record. A revision is read with the
 * resources it holds, as `revisionRelationsOf` gives them.
 */
export const relationsOf = <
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
  ...contentPosts.relationsOf(records),
  newsletter: records.newsletter.nullable(),
  email: records.email.nullable(),
  post_revisions: z.array(records.revision),
});

/** The fields the given `include` adds to a post or page. */
export const includedFields = (include: readonly string[]) => {
  const relations = relationsOf({
    author: users.recordFor(include.includes('authors.roles') ? ['roles'] : []),
    tag: tags.record,
    tier: tiers.postTierRecord,
    newsletter: newsletters.record,
    email: emails.record,
    revision: revisionRecord,
  });
  // Any count asked for adds both feedback counts
  const counted = include.flatMap((name) =>
    name.startsWith('count.') ? [name.slice(6), 'positive_feedback', 'negative_feedback'] : [],
  );

  return {
    ...contentPosts.includedFields(include, relations),
    ...(include.includes('newsletter') && { newsletter: relations.newsletter }),
    ...(include.includes('email') && { email: relations.email }),
    ...(include.some((name) => name.startsWith('post_revisions')) && {
      post_revisions: z.array(
        include.includes('post_revisions.author')
          ? revisionRecord.extend(revisionRelationsOf({ author: users.record }))
          : revisionRecord,
      ),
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

/** A post or page previewed as it will be published, with its type. */
export const previewRecord = withoutEmailSegment.previewRecord.extend(emailSegment.shape);

/** A post sent as an email, as its web version shows it to the member reading it. */
export const emailPostRecord = withoutEmailSegment.emailPostRecord.extend(emailSegment.shape);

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
