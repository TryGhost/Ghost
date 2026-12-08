// Email recipient-filter string handling: plain comma splits, not NQL parses.

import { escapeNqlString } from '@tryghost/nql-string';

export const FREE_SEGMENT = 'status:free';
export const PAID_SEGMENT = 'status:-free';

/**
 * The canonical "everyone" spelling. Selecting both the free and paid
 * checkboxes produces this filter, and the server treats it as all members.
 */
export const EVERYONE_RECIPIENT_FILTER = `${FREE_SEGMENT},${PAID_SEGMENT}`;

const BARE_TIER_ID = /^[a-f0-9]{24}$/;

/** What a segment can name by its slug. */
export type SlugSegmentKey = 'label' | 'tier';

const SLUG_SEGMENT_KEYS: readonly SlugSegmentKey[] = ['label', 'tier'];

// A value in quotes, whose only escapes are `\'` and `\"`, as the filter parser reads one.
const QUOTED_VALUE = /^'((?:\\['"]|[^'"])+)'$/;

// A value without quotes that the filter parser reads as a single value: no space, no character
// the filter syntax uses, and no leading `-`, which negates it.
const BARE_VALUE = /^[^\s'"+,()<>=[\]~-][^\s'"+,()<>=[\]~]*$/;

// The words the filter parser reads as no value, as in `label:null` for members with no label.
const NULL_WORDS = ['null', 'NULL', 'Null'];

/**
 * The segment naming a label or tier by its slug, as `label:'vip'`. The slug is written as
 * quoted text: without quotes, a slug such as `2024` reads as a number.
 */
export function slugSegment(key: SlugSegmentKey, slug: string): string {
  return `${key}:${escapeNqlString(slug)}`;
}

/**
 * The slug a segment's value names, in quotes as Admin writes it now or without them as Admin
 * wrote it before: `'vip'` and `vip` both name `vip`. Null for a value that says something other
 * than one slug, such as `-vip`, `[gold,silver]` or `null`.
 */
export function readSlug(value: string): string | null {
  const quoted = QUOTED_VALUE.exec(value);

  if (quoted) {
    return quoted[1].replace(/\\(['"])/g, '$1');
  }

  return BARE_VALUE.test(value) && !NULL_WORDS.includes(value) ? value : null;
}

/**
 * The label or tier a segment names by its slug, quoted or not and with any space around it:
 * `label:'vip'` and `label:vip` both name the label `vip`. Null for any other segment, including
 * one that negates or lists.
 */
export function readSlugSegment(segment: string): { key: SlugSegmentKey; slug: string } | null {
  const trimmed = segment.trim();

  for (const key of SLUG_SEGMENT_KEYS) {
    if (trimmed.startsWith(`${key}:`)) {
      const slug = readSlug(trimmed.slice(key.length + 1));
      return slug === null ? null : { key, slug };
    }
  }

  return null;
}

/**
 * A segment as Admin writes it now: a label or tier segment saved with its slug unquoted gets
 * the slug quoted. Any other segment is returned as it is.
 */
export function quoteSlugSegment(segment: string): string {
  const named = readSlugSegment(segment);
  return named ? slugSegment(named.key, named.slug) : segment;
}

const SAVED_SEGMENT_PREFIX = 'segment:';

export function savedSegment(slug: string): string {
  return `${SAVED_SEGMENT_PREFIX}${slug}`;
}

export function readSavedSegment(segment: string): string | null {
  const trimmed = segment.trim();
  if (!trimmed.startsWith(SAVED_SEGMENT_PREFIX)) {
    return null;
  }
  const slug = trimmed.slice(SAVED_SEGMENT_PREFIX.length);
  return BARE_VALUE.test(slug) && !NULL_WORDS.includes(slug) ? slug : null;
}

/**
 * Expands the API's legacy segment sentinels into the filters used by Admin,
 * rewrites bare tier ids to `tier_id:<id>`, which Core accepts, and quotes the
 * slug of a label or tier segment saved without quotes.
 */
export function normalizeRecipientFilter(filter: string | null | undefined): string | null {
  if (filter === 'all') {
    return EVERYONE_RECIPIENT_FILTER;
  }
  if (!filter || filter === 'none') {
    return null;
  }
  return filter
    .split(',')
    .map((segment) =>
      BARE_TIER_ID.test(segment.trim()) ? `tier_id:${segment.trim()}` : quoteSlugSegment(segment),
    )
    .join(',');
}

const BASE_SEGMENTS: string[] = [FREE_SEGMENT, PAID_SEGMENT];

export interface RecipientFilterSegments {
  /** Exact `status:free` present among the base segments (the "free members" checkbox). */
  free: boolean;
  /** Exact `status:-free` present among the base segments (the "paid members" checkbox). */
  paid: boolean;
  /**
   * Raw base segments in first-occurrence order. Kept verbatim (untrimmed)
   * because a padded segment like `" status:free"` is classified as a base
   * segment but does not check the free checkbox, and survives a rebuild as-is.
   */
  base: string[];
  /**
   * Raw non-blank segments that are not base segments — `label:<slug>`,
   * `tier:<slug>` and any other custom NQL segments — in first-occurrence order.
   */
  specific: string[];
}

/**
 * Splits a recipient filter into base (free/paid) and specific (label/tier)
 * segments by comma. This is a plain comma split, not an NQL parse: a
 * specific segment whose value contains a comma is split apart.
 */
export function parseRecipientFilter(filter: string | null | undefined): RecipientFilterSegments {
  const items = (filter || '').split(',');
  const base: string[] = [];
  const specific: string[] = [];

  for (const item of items) {
    if (BASE_SEGMENTS.includes(item.trim())) {
      if (!base.includes(item)) {
        base.push(item);
      }
    } else if (item.trim() !== '') {
      if (!specific.includes(item)) {
        specific.push(item);
      }
    }
  }

  return {
    free: base.includes(FREE_SEGMENT),
    paid: base.includes(PAID_SEGMENT),
    base,
    specific,
  };
}

/**
 * Rebuilds a recipient filter string from parsed segments: base segments
 * first, then specific segments, deduplicated, joined by comma. Returns `null` for an
 * empty selection (the "no recipients" state).
 *
 * `paidAvailable: false` drops the paid segment, for when Stripe is not
 * connected.
 */
export function buildRecipientFilter(
  segments: Pick<RecipientFilterSegments, 'base' | 'specific'>,
  { paidAvailable = true }: { paidAvailable?: boolean } = {},
): string | null {
  const selected = new Set([...segments.base, ...segments.specific]);

  if (!paidAvailable) {
    selected.delete(PAID_SEGMENT);
  }

  return Array.from(selected).join(',') || null;
}

export type RecipientType = 'none' | 'all' | 'free' | 'paid' | 'specific';

/**
 * Classifies a recipient filter.
 *
 * The "all" case is a substring check, not a segment check, so any filter
 * containing both `status:free` and `status:-free` anywhere classifies as
 * "all" even alongside other segments — e.g. `label:x,status:free,status:-free`.
 */
export function getRecipientType(filter: string | null | undefined): RecipientType {
  if (!filter) {
    return 'none';
  }

  if (filter === FREE_SEGMENT) {
    return 'free';
  }

  if (filter === PAID_SEGMENT) {
    return 'paid';
  }

  if (filter.includes(FREE_SEGMENT) && filter.includes(PAID_SEGMENT)) {
    return 'all';
  }

  return 'specific';
}

/**
 * Derives the filter that scopes members to a newsletter's audience: actively
 * subscribed to the newsletter, email not disabled, and paid-only when the
 * newsletter's visibility is `paid`.
 */
export function getNewsletterRecipientFilter({
  slug,
  visibility,
}: {
  slug: string;
  visibility?: string;
}): string {
  const filter = [`newsletters.slug:${escapeNqlString(slug)}`, 'email_disabled:0'];

  if (visibility === 'paid') {
    filter.push(PAID_SEGMENT);
  }

  return filter.join('+');
}

/**
 * Composes the full filter sent to the email service: the newsletter's
 * audience filter, optionally AND-ed with the selected recipient filter.
 */
export function getFullRecipientFilter(
  newsletterRecipientFilter: string,
  recipientFilter: string | null | undefined,
): string {
  let filter = newsletterRecipientFilter;

  if (recipientFilter) {
    filter += `+(${recipientFilter})`;
  }

  return filter;
}
