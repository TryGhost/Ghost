import type { Tracer } from '../../lib/tracing/tracer';

// The span names and attribute names for segments, which dashboards query. The service reports
// what happened, and this module decides how it is recorded.

/**
 * Why a change to a segment was rejected:
 *
 * - `not_found`: no segment has the id in the request.
 * - `name_taken`: another segment already has the name, or a name the database counts as the
 *   same.
 * - `filter_unparseable`: the filter the segment would be saved with isn't valid NQL.
 * - `slug_changed`: the request has a slug that isn't the segment's own.
 * - `slug_taken`: another segment has the slug the new segment was given.
 * - `slug_unusable`: a filter can't name a segment by the slug the new segment was given.
 * - `no_free_slug`: every slug minted from the new segment's name is taken.
 * - `filter_names_segment`: the filter the segment would be saved with names a segment.
 * - `order_out_of_date`: a new order doesn't name every segment exactly once.
 * - `in_use`: a post's pending send names the segment a delete names.
 *
 * Any other error is a failure.
 */
export type SegmentRejection =
  | 'not_found'
  | 'name_taken'
  | 'filter_unparseable'
  | 'slug_changed'
  | 'slug_taken'
  | 'slug_unusable'
  | 'no_free_slug'
  | 'filter_names_segment'
  | 'order_out_of_date'
  | 'in_use';

/** What a command that changes a segment reports. */
export interface SegmentChangeAttempt {
  /**
   * Call before throwing the error that rejects the change. The span still fails with that
   * error, and records `reason`, so a dashboard can distinguish rejected changes from failed ones.
   */
  rejecting(reason: SegmentRejection): void;
  /** Call when the change succeeds without writing, because the segment already matches it. */
  unchanged(): void;
}

/** The name of the span for each command that changes a segment. */
const CHANGE_SPANS = {
  add: 'segments.add',
  edit: 'segments.edit',
  reorder: 'segments.reorder',
  delete: 'segments.delete',
} as const;

export type SegmentsTracking = ReturnType<typeof segmentsTracking>;

export function segmentsTracking({ tracer }: { tracer: Tracer }) {
  return {
    /**
     * Records one span for each command that changes a segment. When the command opens its own
     * transaction, the span includes the commit. When
     * the command joins the caller's transaction, the span ends before the caller commits, so a
     * change the caller then rolls back is still recorded as a success.
     */
    change<Result>(
      command: keyof typeof CHANGE_SPANS,
      run: (attempt: SegmentChangeAttempt) => Promise<Result>,
    ): Promise<Result> {
      return tracer.track(CHANGE_SPANS[command], (span) =>
        run({
          rejecting(reason) {
            span.setAttribute('rejection', reason);
          },
          unchanged() {
            span.setAttribute('unchanged', true);
          },
        }),
      );
    },
  };
}
