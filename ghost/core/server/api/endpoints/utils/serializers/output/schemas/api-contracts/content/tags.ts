import { z } from 'zod';
import { browseResponse, id, resourceResponse } from '../response';

export const INCLUDES = ['count.posts'] as const;

/** A tag as the Content API returns it. */
export const record = z.strictObject({
  id,
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  feature_image: z.string().nullable(),
  visibility: z.enum(['public', 'internal']),
  og_image: z.string().nullable(),
  og_title: z.string().nullable(),
  og_description: z.string().nullable(),
  twitter_image: z.string().nullable(),
  twitter_title: z.string().nullable(),
  twitter_description: z.string().nullable(),
  meta_title: z.string().nullable(),
  meta_description: z.string().nullable(),
  codeinjection_head: z.string().nullable(),
  codeinjection_foot: z.string().nullable(),
  canonical_url: z.string().nullable(),
  accent_color: z.string().nullable(),
  url: z.string(),
});

/** A tag read with `include=count.posts`. */
export const recordWithPostCount = record.extend({
  count: z.strictObject({ posts: z.number().int().nonnegative() }),
});

/** The tag record returned for the given `include`. */
export const recordFor = (include: readonly string[]) =>
  include.includes('count.posts') ? recordWithPostCount : record;

const responsesOf = <Item extends z.ZodType>(item: Item) => ({
  browse: browseResponse('tags', item),
  read: resourceResponse('tags', item),
});

export const responses = responsesOf(record);
export const responsesWithPostCount = responsesOf(recordWithPostCount);

/** The response schemas for a request's parsed options. */
export const responsesFor = (request: { include?: readonly string[] }) =>
  request.include?.includes('count.posts') ? responsesWithPostCount : responses;

export type TagRecord = z.output<typeof record>;
export type TagRecordWithPostCount = z.output<typeof recordWithPostCount>;
export type TagsBrowseResponse = z.output<typeof responses.browse>;
/** The body of a `read` response. */
export type TagResponse = z.output<typeof responses.read>;
