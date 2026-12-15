import { z } from 'zod';
import { browseResponse, id, resourceResponse } from '../response';

export const INCLUDES = ['count.posts'] as const;

/** A staff user as the Content API returns them. */
export const record = z.strictObject({
  id,
  name: z.string(),
  slug: z.string(),
  profile_image: z.string().nullable(),
  cover_image: z.string().nullable(),
  bio: z.string().nullable(),
  website: z.string().nullable(),
  location: z.string().nullable(),
  facebook: z.string().nullable(),
  twitter: z.string().nullable(),
  threads: z.string().nullable(),
  bluesky: z.string().nullable(),
  mastodon: z.string().nullable(),
  tiktok: z.string().nullable(),
  youtube: z.string().nullable(),
  instagram: z.string().nullable(),
  linkedin: z.string().nullable(),
  meta_title: z.string().nullable(),
  meta_description: z.string().nullable(),
  url: z.string(),
});

/** An author read with `include=count.posts`. */
export const recordWithPostCount = record.extend({
  count: z.strictObject({ posts: z.number().int().nonnegative() }),
});

/** The author record returned for the given `include`. */
export const recordFor = (include: readonly string[]) =>
  include.includes('count.posts') ? recordWithPostCount : record;

const responsesOf = <Item extends z.ZodType>(item: Item) => ({
  browse: browseResponse('authors', item),
  read: resourceResponse('authors', item),
});

export const responses = responsesOf(record);
export const responsesWithPostCount = responsesOf(recordWithPostCount);

/** The response schemas for a request's parsed options. */
export const responsesFor = (request: { include?: readonly string[] }) =>
  request.include?.includes('count.posts') ? responsesWithPostCount : responses;

export type AuthorRecord = z.output<typeof record>;
export type AuthorRecordWithPostCount = z.output<typeof recordWithPostCount>;
export type AuthorsBrowseResponse = z.output<typeof responses.browse>;
/** The body of a `read` response. */
export type AuthorResponse = z.output<typeof responses.read>;
