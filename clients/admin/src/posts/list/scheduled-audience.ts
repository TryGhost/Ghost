import { formatNumber } from '@tryghost/shade/utils';
import type { Segment } from '@tryghost/admin-x-framework/api/segments';
import type { Tier } from '@tryghost/admin-x-framework/api/tiers';
import {
  getRecipientType,
  getScheduledRecipientAudience,
  parseRecipientFilter,
  type RecipientType,
} from '@tryghost/admin-x-framework/utils/recipient-filter';

/**
 * Who a scheduled email will reach, as the posts list describes it.
 *
 * The row gives a count and the kind of audience in the publish flow's words
 * ("all", "free", "paid", "specific") and never lists tiers or labels. A
 * "specific" audience carries its parsed segments so the row's tooltip can
 * name them.
 */

export type AudienceKind = Exclude<RecipientType, 'none'>;

export interface AudienceSegments {
  free: boolean;
  paid: boolean;
  tierSlugs: string[];
  tierIds: string[];
  memberSegmentSlugs: string[];
  labelSlugs: string[];
  /** Segments this list doesn't recognise. Counted, never printed. */
  otherCount: number;
}

export interface ScheduledAudience {
  kind: AudienceKind;
  /** The members filter to count, scoped to the newsletter's subscribers. */
  countFilter: string;
  /** Only for a "specific" audience; the other kinds say it all. */
  segments: AudienceSegments | null;
}

/** The newsletter fields the audience depends on. */
export interface AudienceNewsletter {
  slug: string;
  visibility?: string;
}

/** The specific segments the publish flow writes, longest prefix first. */
const SEGMENT_PREFIXES = [
  ['tier_id:', 'tierIds'],
  ['tier:', 'tierSlugs'],
  ['product:', 'tierSlugs'],
  ['segment:', 'memberSegmentSlugs'],
  ['label:', 'labelSlugs'],
] as const;

/** Expands the legacy array spelling before the shared comma-based parser sees it. */
function expandLegacyProductArrays(filter: string): string {
  return filter.replace(/products:\[([^\]]*)\]/g, (_match, values: string) =>
    values
      .split(',')
      .map((value) => `product:${value.trim()}`)
      .join(','),
  );
}

function segmentValue(value: string): string {
  const trimmed = value.trim();
  const quoted = /^(['"])(.*)\1$/.exec(trimmed);
  return quoted ? quoted[2] : trimmed;
}

/**
 * Splits a filter the way the publish flow does, then sorts its specific
 * segments into tiers, member segments and labels. Anything else is only counted.
 */
export function parseAudienceSegments(filter: string): AudienceSegments {
  const { free, paid, specific } = parseRecipientFilter(expandLegacyProductArrays(filter));
  const segments: AudienceSegments = {
    free,
    paid,
    tierSlugs: [],
    tierIds: [],
    memberSegmentSlugs: [],
    labelSlugs: [],
    otherCount: 0,
  };

  for (const raw of specific) {
    const segment = raw.trim();
    const match = SEGMENT_PREFIXES.find(([prefix]) => segment.startsWith(prefix));
    const value = match ? segmentValue(segment.slice(match[0].length)) : '';

    if (match && value) {
      segments[match[1]].push(value);
    } else {
      segments.otherCount += 1;
    }
  }

  return segments;
}

/**
 * The audience of a scheduled email, read the way the editor reads it: only a
 * post with a newsletter is sent, `none` sends to no one, and a post saved
 * without a segment goes to the newsletter's whole audience. `null` when
 * nothing will be emailed.
 */
export function getScheduledAudience(
  emailSegment: string | null | undefined,
  newsletter: AudienceNewsletter | null | undefined,
): ScheduledAudience | null {
  const audience = getScheduledRecipientAudience(emailSegment, newsletter);

  if (!audience) {
    return null;
  }

  // Ignore harmless persisted padding when classifying and describing the
  // audience. Keep the original segment in the count filter sent to Core.
  const described = audience.segment
    .split(',')
    .map((part) => part.trim())
    .join(',');
  const kind = getRecipientType(described);

  if (kind === 'none') {
    return null;
  }

  return {
    kind,
    countFilter: audience.filter,
    segments: kind === 'specific' ? parseAudienceSegments(described) : null,
  };
}

/**
 * "all 1,240 members", "902 free members", "290 specific members", or the
 * same without a number while the count is unknown. "All" only for more than
 * one or an unknown count, as in the publish flow.
 */
export function getAudiencePhrase(kind: AudienceKind, count?: number | null): string {
  const known = typeof count === 'number';
  const noun = known && count === 1 ? 'member' : 'members';
  const number = known ? formatNumber(count) : null;

  if (kind === 'all') {
    // "all 0 members" and "all 1 member" read wrong, so just the number.
    return [!known || count > 1 ? 'all' : null, number, noun].filter(Boolean).join(' ');
  }

  return [number, kind, noun].filter(Boolean).join(' ');
}

/** A tier as the tooltip needs it. */
export type AudienceTier = Pick<Tier, 'id' | 'slug' | 'name' | 'active'>;

/** A member segment as the tooltip needs it. */
export type AudienceMemberSegment = Pick<Segment, 'slug' | 'name'>;

export interface AudienceLookup {
  /** Every paid tier in the site's order, or `null` while unknown. */
  paidTiers: AudienceTier[] | null;
  /** False when the tiers list may continue on another page. */
  tiersComplete: boolean;
  /** Every member segment in the site's order, or `null` while unknown. */
  memberSegments: AudienceMemberSegment[] | null;
  /**
   * The names of the first few matching labels, A to Z, or `null` while
   * unknown. Slugs that match no label are left out.
   */
  labelNames: string[] | null;
}

/** Past this many, the rest of a list of names is counted rather than named. */
export const NAMED_LIMIT = 3;
/** Names longer than this are cut with an ellipsis. */
export const NAME_MAX_LENGTH = 24;

function plural(count: number, word: string): string {
  return `${formatNumber(count)} ${word}${count === 1 ? '' : 's'}`;
}

export function clipName(name: string): string {
  if (name.length <= NAME_MAX_LENGTH) {
    return name;
  }
  return `${name.slice(0, NAME_MAX_LENGTH - 1).trimEnd()}…`;
}

/**
 * Names the first few, then counts the rest — including any that no longer
 * match a tier or label, so a deleted one is never shown by its slug.
 */
function namedList(names: string[], total: number): string {
  const shown = names.slice(0, NAMED_LIMIT).map(clipName);
  const rest = total - shown.length;
  return rest > 0 ? `${shown.join(', ')} and ${formatNumber(rest)} more` : shown.join(', ');
}

function tiersLine(segments: AudienceSegments, lookup: AudienceLookup): string | null {
  const total = segments.tierSlugs.length + segments.tierIds.length;
  if (total === 0) {
    return null;
  }

  if (!lookup.paidTiers) {
    return plural(total, 'tier');
  }

  // In the site's order, so the same post always shows the same names.
  const matched = lookup.paidTiers.filter(
    (tier) => segments.tierSlugs.includes(tier.slug) || segments.tierIds.includes(tier.id),
  );
  const activePaid = lookup.paidTiers.filter((tier) => tier.active);
  const coversEveryActiveTier =
    lookup.tiersComplete &&
    activePaid.length > 1 &&
    matched.length === total &&
    matched.every((tier) => tier.active) &&
    activePaid.every((tier) => matched.includes(tier));

  if (coversEveryActiveTier) {
    return 'All paid tiers';
  }

  if (matched.length === 0) {
    return plural(total, 'tier');
  }

  return `${total === 1 ? 'Tier' : 'Tiers'}: ${namedList(
    matched.map((tier) => tier.name),
    total,
  )}`;
}

function memberSegmentsLine(segments: AudienceSegments, lookup: AudienceLookup): string | null {
  const total = segments.memberSegmentSlugs.length;
  if (total === 0) {
    return null;
  }

  // In the site's order, so the same post always shows the same names.
  const matched = (lookup.memberSegments ?? []).filter(
    (memberSegment) =>
      memberSegment.slug !== undefined && segments.memberSegmentSlugs.includes(memberSegment.slug),
  );

  if (matched.length === 0) {
    return plural(total, 'segment');
  }

  return `${total === 1 ? 'Segment' : 'Segments'}: ${namedList(
    matched.map((memberSegment) => memberSegment.name),
    total,
  )}`;
}

function labelsLine(segments: AudienceSegments, lookup: AudienceLookup): string | null {
  const total = segments.labelSlugs.length;
  if (total === 0) {
    return null;
  }

  if (!lookup.labelNames || lookup.labelNames.length === 0) {
    return plural(total, 'label');
  }

  return `${total === 1 ? 'Label' : 'Labels'}: ${namedList(lookup.labelNames, total)}`;
}

/**
 * The tooltip lines for a "specific" audience: one per kind, so it never grows
 * past five lines however large the filter is.
 */
export function getAudienceBreakdown(segments: AudienceSegments, lookup: AudienceLookup): string[] {
  return [
    segments.free ? 'Free members' : null,
    segments.paid ? 'Paid members' : null,
    tiersLine(segments, lookup),
    memberSegmentsLine(segments, lookup),
    labelsLine(segments, lookup),
    segments.otherCount > 0 ? plural(segments.otherCount, 'other condition') : null,
  ].filter((line): line is string => line !== null);
}
