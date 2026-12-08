/**
 * Turns the posts/pages URL params into the API queries that back the list.
 *
 * Two things here are load-bearing beyond "it fetches posts":
 *
 * - The list is not one query but three, drained in order (scheduled, then
 *   drafts, then published/sent), each with its own default sort. Drafts have
 *   no `published_at`, so they sort by when they were last touched.
 * - `buildAllFilter` also feeds the inverted "select all" filter that bulk
 *   edit and bulk delete run against server-side, including posts that were
 *   never loaded. Its exact output matters.
 */

import { escapeNqlString } from '@tryghost/nql-string';

export type PostStatus = 'draft' | 'scheduled' | 'published' | 'sent';

/** The three queries the list is assembled from, in render order. */
export type PostBucket = 'scheduled' | 'draft' | 'publishedAndSent';

export const BUCKET_ORDER: readonly PostBucket[] = ['scheduled', 'draft', 'publishedAndSent'];

const ALL_STATUSES: readonly PostStatus[] = ['draft', 'scheduled', 'published', 'sent'];

/** Rows per request; also decides when a bucket "opens". */
export const POSTS_PER_PAGE = 30;

/**
 * The URL params the screen is addressed by. This shape is the source of
 * truth: it is what the URL carries and what sidebar saved views persist.
 *
 * `type` is a comma-separated list of statuses, matched with OR. `featured` is
 * `true` or `false` and ANDs with the rest.
 */
export interface PostListParams {
  type?: string | null;
  featured?: string | null;
  visibility?: string | null;
  author?: string | null;
  tag?: string | null;
  order?: string | null;
}

export interface PostFilterContext {
  /**
   * Set for authors and contributors, who may only ever see their own posts.
   * When set it wins over the `author` param entirely.
   */
  ownAuthorSlug?: string | null;
}

/** Legacy `type` value from before `featured` was its own param. */
export const LEGACY_FEATURED_TYPE = 'featured';

export function splitTypeParam(type?: string | null): string[] {
  return (type ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

/**
 * The statuses a `type` param selects. Values that aren't statuses (including
 * the legacy `featured`) select nothing, and selecting nothing means every
 * status.
 */
export function getStatusesForType(type?: string | null): PostStatus[] {
  const selected = splitTypeParam(type);
  const statuses = ALL_STATUSES.filter((status) => selected.includes(status));

  return statuses.length > 0 ? statuses : [...ALL_STATUSES];
}

/** `?type=featured` predates the `featured` param and still means featured. */
export function getFeaturedValue(params: PostListParams): 'true' | 'false' | null {
  if (params.featured === 'true' || params.featured === 'false') {
    return params.featured;
  }

  return splitTypeParam(params.type).includes(LEGACY_FEATURED_TYPE) ? 'true' : null;
}

function statusClause(statuses: PostStatus[]): string {
  return statuses.length === 1 ? statuses[0] : `[${statuses.join(',')}]`;
}

/**
 * Joins `key:value` pairs with `+`, dropping blanks. Values are interpolated
 * verbatim - `visibility=[paid,tiers]` is an opaque option value, not
 * structure to be parsed.
 *
 * "Blank" includes whitespace-only strings, so
 * `?tag=%20%20` produces no clause. These strings are
 * compared against saved views and run server-side by bulk delete, so they have
 * to agree exactly.
 */
function toFilterString(clauses: Array<[string, string | null | undefined]>): string {
  return clauses
    .filter((entry): entry is [string, string] => {
      const value = entry[1];
      return value !== null && value !== undefined && value.trim() !== '';
    })
    .map(([key, value]) => `${key}:${value}`)
    .join('+');
}

/**
 * A tag's or author's slug as a filter value: quoted text, since a slug such
 * as `2024` reads as a number without quotes. Space around the slug, which the
 * filter ignored when it wasn't quoted, is left out, and a blank slug stays
 * blank.
 */
function slugValue(slug: string | null | undefined): string | null {
  const trimmed = slug?.trim();
  return trimmed ? escapeNqlString(trimmed) : null;
}

/**
 * Clause order is fixed (tag, visibility, status, featured, authors) so the
 * same params always build the same filter.
 */
function filterClauses(
  params: PostListParams,
  statuses: PostStatus[],
  { ownAuthorSlug }: PostFilterContext,
): Array<[string, string | null | undefined]> {
  return [
    ['tag', slugValue(params.tag)],
    ['visibility', params.visibility],
    ['status', statusClause(statuses)],
    ['featured', getFeaturedValue(params)],
    ['authors', slugValue(ownAuthorSlug || params.author)],
  ];
}

/**
 * The filter for everything matching the current params, across all statuses.
 * Used as the parent filter for bulk actions on an inverted selection.
 */
export function buildAllFilter(params: PostListParams, context: PostFilterContext = {}): string {
  return toFilterString(filterClauses(params, getStatusesForType(params.type), context));
}

/** Which of the three queries the current params need, in render order. */
export function getActiveBuckets(params: PostListParams): PostBucket[] {
  const statuses = getStatusesForType(params.type);

  return BUCKET_ORDER.filter((bucket) => {
    if (bucket === 'publishedAndSent') {
      return statuses.includes('published') || statuses.includes('sent');
    }
    return statuses.includes(bucket);
  });
}

function bucketStatuses(bucket: PostBucket, params: PostListParams): PostStatus[] {
  if (bucket !== 'publishedAndSent') {
    return [bucket];
  }

  // The bucket is shared, but filtering by Published must not return emails.
  return getStatusesForType(params.type).filter(
    (status): status is PostStatus => status === 'published' || status === 'sent',
  );
}

export function buildBucketFilter(
  bucket: PostBucket,
  params: PostListParams,
  context: PostFilterContext = {},
): string {
  return toFilterString(filterClauses(params, bucketStatuses(bucket, params), context));
}

/**
 * An explicit `order` param overrides every bucket. Otherwise drafts sort by
 * `updated_at` (they have no publish date) and the rest by `published_at`.
 */
export function getBucketOrder(bucket: PostBucket, order?: string | null): string {
  if (order) {
    return order;
  }

  return bucket === 'draft' ? 'updated_at desc' : 'published_at desc';
}

/**
 * Search params for one bucket's request.
 *
 * `include` is omitted on purpose: with neither `include` nor `columns` set,
 * the server's `defaultRelations` attaches exactly what the list renders -
 * tags, authors, authors.roles, email, tiers, newsletter, count.clicks
 * (`ghost/.../serializers/input/posts.js:81`). Sending `columns` would
 * *disable* that, so don't.
 *
 * `formats` is omitted because it makes no difference: `defaultFormat` fills
 * in `mobiledoc,lexical` server-side when the client leaves it out.
 */
export function getBucketSearchParams(
  bucket: PostBucket,
  params: PostListParams,
  context: PostFilterContext = {},
): Record<string, string> {
  return {
    filter: buildBucketFilter(bucket, params, context),
    order: getBucketOrder(bucket, params.order),
    limit: String(POSTS_PER_PAGE),
  };
}
