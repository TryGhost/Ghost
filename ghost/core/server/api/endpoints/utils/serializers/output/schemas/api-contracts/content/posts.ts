import { z } from 'zod';
import { browseResponse, id, resourceResponse } from '../response';
import * as authors from './authors';
import * as tags from './tags';
import * as tiers from './tiers';

export const INCLUDES = ['authors', 'tags', 'tiers', 'sentiment'] as const;

export const FORMATS = ['html', 'plaintext'] as const;

/** The Content API returns a post's dates in the site's timezone. */
const siteDatetime = z.iso.datetime({ offset: true });

const text = z.string().nullable();

export const status = z.enum(['draft', 'published', 'scheduled', 'sent']);

/**
 * The Content API post, without its relations. `html` and `plaintext` depend on the request's
 * `formats`. When `access` is false, the post's gated content has been removed.
 */
export const record = z.strictObject({
  id,
  uuid: z.string(),
  title: z.string(),
  slug: z.string(),
  html: text.optional(),
  comment_id: text,
  plaintext: z.string().optional(),
  feature_image: text,
  featured: z.boolean(),
  visibility: z.enum(['public', 'members', 'paid', 'tiers']),
  created_at: siteDatetime,
  updated_at: siteDatetime.nullable(),
  published_at: siteDatetime.nullable(),
  custom_excerpt: text,
  codeinjection_head: text,
  codeinjection_foot: text,
  custom_template: text,
  canonical_url: text,
  url: z.string(),
  excerpt: text,
  reading_time: z.number().int().nonnegative().optional(),
  access: z.boolean(),
  /**
   * Under the `contentApiMemberReads` Labs flag, when `formats` includes `lexical`: how much of
   * the post this reader may read. `preview` means the body stops at the paywall.
   */
  content_access: z.enum(['full', 'preview', 'none']).optional(),
  /**
   * Under the `contentApiMemberReads` Labs flag, when a read's `formats` includes `lexical`: the
   * post's Lexical gated for this reader, or null when they may read none of it.
   */
  lexical: text.optional(),
  comments: z.boolean(),
  og_image: text,
  og_title: text,
  og_description: text,
  twitter_image: text,
  twitter_title: text,
  twitter_description: text,
  meta_title: text,
  meta_description: text,
  email_subject: text,
  frontmatter: text,
  feature_image_alt: text,
  feature_image_caption: text,
});

/** A post's member stats: its feedback score, as a percentage. */
export const stats = z.strictObject({ sentiment: z.number().int().nonnegative() });

/**
 * Returns a post's relation fields, such as `tags` and `primary_tag`, using the given record for
 * each kind of related record.
 */
export const relationFields = <
  Author extends z.ZodType,
  Tag extends z.ZodType,
  Tier extends z.ZodType,
>(records: {
  author: Author;
  tag: Tag;
  tier: Tier;
}) => ({
  authors: z.array(records.author),
  primary_author: records.author.nullable(),
  tags: z.array(records.tag),
  primary_tag: records.tag.nullable(),
  tiers: z.array(records.tier),
});

const defaultRelations = relationFields({
  author: authors.record,
  tag: tags.record,
  tier: tiers.postTierRecord,
});

/** The fields the given `include` adds to a post or page, taken from `relations`. */
export const includedFields = (
  include: readonly string[],
  relations: Pick<typeof defaultRelations, keyof typeof defaultRelations> = defaultRelations,
) => ({
  ...(include.includes('authors') && {
    authors: relations.authors,
    primary_author: relations.primary_author,
  }),
  ...(include.includes('tags') && { tags: relations.tags, primary_tag: relations.primary_tag }),
  ...(include.includes('tiers') && { tiers: relations.tiers }),
  ...(include.includes('sentiment') && stats.shape),
});

/** The post record returned for the given `include`. */
export const recordFor = (include: readonly string[]) => record.extend(includedFields(include));

/**
 * A preview of a post or page: the Content API post plus its `status`, its `type` and a page's
 * `show_title_and_feature_image`.
 */
export const previewRecord = record.extend({
  status,
  type: z.enum(['post', 'page']),
  show_title_and_feature_image: z.boolean().optional(),
});

const responsesOf = <Item extends z.ZodType>(item: Item) => ({
  browse: browseResponse('posts', item),
  read: resourceResponse('posts', item),
});

export const responses = responsesOf(record);

/** The response schemas for a request's parsed options. */
export const responsesFor = (request: { include?: readonly string[] }) =>
  responsesOf(recordFor(request.include ?? []));

export type PostRecord = z.output<typeof record>;
export type PostsBrowseResponse = z.output<typeof responses.browse>;
/** The body of a `read` response. */
export type PostResponse = z.output<typeof responses.read>;
