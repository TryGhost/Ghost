import errors from '@tryghost/errors';
import type { Transform } from '../lib/filters';
import { expandSegments, namesSegment, type SegmentSource } from '../services/segments/expansion';
import type { SegmentsService } from '../services/segments/service';

// A members filter names a saved segment by its slug with the `segment` key. The members model's
// first filter step reads the segments a filter names and replaces each `segment` statement with
// the segment's own filter, whoever runs the query.

/** What members filters read the segments they name with. Boot supplies it. */
export interface FilterSegments {
  /** Whether members filters can name segments, which the memberSegments flag decides. */
  isEnabled: () => boolean;
  /** Reads segments, in the given transaction or on the default connection. */
  browse: SegmentsService['browse'];
}

let segments: FilterSegments | undefined;

/** Gives members filters the segments they name. Boot calls this once the segments service is ready. */
export function readSegmentsWith(source: FilterSegments): void {
  segments = source;
}

type SegmentStepContext = Parameters<Transform>[1] & {
  readonly segmentSource?: SegmentSource;
};

/**
 * The step that puts each segment a members filter names in its place. Given a `segmentSource`,
 * the segments are read from it alone. Otherwise, while segments are off, or before boot supplies
 * them, `segment` isn't a members filter key and a filter that names a segment is rejected, and
 * while they are on the segments are read, in the query's transaction when it runs in one; see
 * `expandSegments` for the errors a filter that names them can fail with.
 */
export const segmentStep: Transform = async (
  filter,
  { transacting, segmentSource }: SegmentStepContext,
) => {
  if (segmentSource !== undefined) {
    return expandSegments(filter, segmentSource);
  }
  const source = segments;
  if (!source?.isEnabled()) {
    if (namesSegment(filter)) {
      throw new errors.BadRequestError({
        message: 'Segments cannot be used in this filter.',
        property: 'filter',
      });
    }
    return filter;
  }
  return expandSegments(filter, (slugs) => source.browse({ slugs }, transacting));
};
