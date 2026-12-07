import errors from '@tryghost/errors';
import { z } from 'zod';
import {
  type ParsedFilter,
  filterError,
  parseFilter,
  statementsIn,
  type Transform,
} from '../../lib/filters';
import {
  decodeOrReject,
  filterNamesSegment,
  isPlainObject,
  namesSegment,
  Segment,
  SEGMENT_KEY,
  type SegmentData,
  SegmentSlug,
  type ValidSegmentFilter,
} from './models';
import type { SegmentsService } from './service';

// A members filter names a segment with the `segment` key, whose value is the segment's slug, as
// in `segment:all-paid` or `segment:[all-paid,engaged]`, and leaves one out with
// `segment:-all-paid` or `segment:-[all-paid,engaged]`. Before a members query runs, each `segment`
// statement of the parsed filter is replaced by the segment's own parsed filter, and a left-out
// segment by a `$nor` of it, which matches every member the segment doesn't, including a member
// with no value in a field the segment tests.

/**
 * Reads the segments with any of `slugs`, from the segments table or from a copy of them, such as
 * the one an email will keep of the segments it was sent to.
 */
export type SegmentSource = (slugs: readonly SegmentSlug[]) => Promise<readonly SegmentData[]>;

type ParsedNode = Record<string, unknown>;

const SegmentSlugs = z.array(z.string()).min(1);

/**
 * The slugs a `segment` statement names, and whether a member has to be in any of them, in every
 * one, or in none.
 */
const SegmentStatement = z.union([
  z.string().transform((slug) => ({ slugs: [slug], match: 'any' as const })),
  z
    .strictObject({ $in: SegmentSlugs })
    .transform(({ $in }) => ({ slugs: $in, match: 'any' as const })),
  z
    .strictObject({ $all: SegmentSlugs })
    .transform(({ $all }) => ({ slugs: $all, match: 'every' as const })),
  z
    .strictObject({ $ne: z.string() })
    .transform(({ $ne }) => ({ slugs: [$ne], match: 'none' as const })),
  z
    .strictObject({ $nin: SegmentSlugs })
    .transform(({ $nin }) => ({ slugs: $nin, match: 'none' as const })),
]);

const statementError = () =>
  filterError(errors.BadRequestError, {
    code: 'FILTER_SEGMENT_INVALID',
    message: 'Invalid segment filter.',
    context:
      'A filter names a segment by its slug, as in segment:<slug>, segment:[<slug>,<slug>] for any of several, or segment:[<slug>+<slug>] for all of them, and leaves segments out as in segment:-<slug> or segment:-[<slug>,<slug>].',
    property: 'filter',
  });

const notFoundError = (slugs: readonly string[]) =>
  filterError(errors.ValidationError, {
    code: 'FILTER_SEGMENT_NOT_FOUND',
    message: 'Segment not found.',
    context: `No segment has the slug ${slugs.join(', ')}.`,
    property: 'filter',
  });

/**
 * Parses a `segment` statement's value, with its slugs in lowercase as slugs are minted, so a
 * filter names a segment whatever the case it writes the slug in, as MySQL compares a label's
 * slug.
 */
function statementOf(value: unknown) {
  const parsed = SegmentStatement.safeParse(value);
  if (!parsed.success) {
    throw statementError();
  }
  return { ...parsed.data, slugs: parsed.data.slugs.map((slug) => slug.toLowerCase()) };
}

function slugsNamedIn(filter: ParsedFilter): string[] {
  return statementsIn(filter)
    .filter(({ key }) => key === SEGMENT_KEY)
    .flatMap(({ value }) => statementOf(value).slugs);
}

/** Replaces each `segment` statement in `node`, and in the filters it holds, with its segments' filters. */
function expandObject(
  node: ParsedFilter,
  definitions: ReadonlyMap<string, ValidSegmentFilter>,
): ParsedFilter {
  const conditions: ParsedFilter[] = [];
  const rest: ParsedNode = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === SEGMENT_KEY) {
      conditions.push(expandStatement(value, definitions));
    } else {
      rest[key] = expandNode(value, definitions);
    }
  }
  if (conditions.length === 0) {
    return rest;
  }
  if (Object.keys(rest).length > 0) {
    conditions.push(rest);
  }
  return conditions.length === 1 ? conditions[0] : { $and: conditions };
}

/** Replaces each `segment` statement in `node`, a filter, a list of filters or a value. */
function expandNode(node: unknown, definitions: ReadonlyMap<string, ValidSegmentFilter>): unknown {
  if (Array.isArray(node)) {
    return node.map((child) => expandNode(child, definitions));
  }
  if (!isPlainObject(node)) {
    return node;
  }
  return expandObject(node, definitions);
}

/** The filter that selects the members a `segment` statement names, or leaves out. */
function expandStatement(
  value: unknown,
  definitions: ReadonlyMap<string, ValidSegmentFilter>,
): ParsedFilter {
  const { slugs, match } = statementOf(value);
  const filters = slugs.map((slug) => {
    const definition = definitions.get(slug);
    if (definition === undefined) {
      throw new errors.IncorrectUsageError({
        message: `Segment ${slug} was not read before the filter was expanded.`,
      });
    }
    // A copy for each place that names a segment, so changing one copy can't change another
    return structuredClone(definition.condition.node);
  });
  if (match === 'none') {
    return { $nor: filters };
  }
  if (filters.length === 1) {
    return filters[0];
  }
  return match === 'every' ? { $and: filters } : { $or: filters };
}

/**
 * Reads the segments `filter` names from `source` and returns the filter with each `segment`
 * statement replaced by the segment's own filter. Throws a ValidationError when a text value is no
 * stored segment's slug, as a segment's id in quotes isn't, so a filter never runs without a
 * segment it names. Throws a BadRequestError for a value that isn't text, such as an unquoted
 * value the filter parser reads as a number, or an operator `segment` doesn't support.
 */
export async function expandSegments(
  filter: ParsedFilter,
  source: SegmentSource,
): Promise<ParsedFilter> {
  const named = slugsNamedIn(filter);
  if (named.length === 0) {
    return filter;
  }
  const unique = [...new Set(named)];
  const invalid = unique.filter((slug) => !SegmentSlug.safeParse(slug).success);
  if (invalid.length > 0) {
    throw notFoundError(invalid);
  }
  const slugs = unique.map((slug) => SegmentSlug.parse(slug));

  const found = new Map((await source(slugs)).map((segment) => [segment.slug, segment]));
  const missing = slugs.filter((slug) => !found.has(slug));
  if (missing.length > 0) {
    throw notFoundError(missing);
  }
  const definitions = new Map(
    slugs
      .flatMap((slug) => found.get(slug) ?? [])
      .map((segment) => [segment.slug, decodeOrReject(Segment, segment, segment).filter]),
  );
  return expandObject(filter, definitions);
}

export function segmentSlugsIn(filter: string): string[] {
  if (!filterNamesSegment(filter)) {
    return [];
  }
  return [...new Set(slugsNamedIn(parseFilter(filter)))];
}

// A members filter names a saved segment by its slug with the `segment` key. The members model's
// first filter step reads the segments a filter names and replaces each `segment` statement with
// the segment's own filter, whoever runs the query.

/** What members filters read the segments they name with. Boot supplies it. */
export interface FilterSegments {
  /** Reads segments, in the given transaction or on the default connection. */
  browse: SegmentsService['browse'];
}

let segments: FilterSegments | undefined;

/** Gives members filters the segments they name. Boot calls this once the segments service is ready. */
export function readSegmentsWith(source: FilterSegments): void {
  segments = source;
}

/**
 * The step that puts each segment a members filter names in its place. Before boot supplies them,
 * `segment` isn't a members filter key and a filter that names a segment is rejected. Otherwise
 * the segments are read, in the query's transaction when it runs in one; see `expandSegments` for
 * the errors a filter that names them can fail with. Whether a caller may name a segment is the
 * Admin API's decision, not this step's.
 */
export const segmentStep: Transform<Readonly<Record<typeof SEGMENT_KEY, string>>> = async (
  filter,
  { transacting },
) => {
  const source = segments;
  if (!source) {
    if (namesSegment(filter)) {
      throw filterError(errors.BadRequestError, {
        code: 'FILTER_SEGMENTS_DISABLED',
        message: 'Segments cannot be used in this filter.',
        property: 'filter',
      });
    }
    return filter;
  }
  return expandSegments(filter, (slugs) => source.browse({ slugs }, transacting));
};
