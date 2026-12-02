import errors from '@tryghost/errors';
import type { Tracer } from '../../lib/tracing/tracer';
import { SegmentError, SegmentNotFoundError } from './errors';
import { FILTER_NAMES_SEGMENT, FILTER_UNPARSEABLE } from './models';

// The span names and attribute names for segments, which dashboards query. The service reports
// what happened, and this module decides how it is recorded.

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
  | 'in_use'
  | 'invalid';

const RULE_REJECTIONS = new Map<string | null, SegmentRejection>(
  [FILTER_UNPARSEABLE, FILTER_NAMES_SEGMENT].map(({ code, reason }) => [code, reason]),
);

/** What a command that changes a segment reports. */
export interface SegmentChangeAttempt {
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
      return tracer.track(CHANGE_SPANS[command], async (span) => {
        try {
          return await run({
            unchanged() {
              span.setAttribute('unchanged', true);
            },
          });
        } catch (err) {
          if (err instanceof SegmentError || err instanceof SegmentNotFoundError) {
            span.setAttribute('rejection', err.reason);
          } else if (err instanceof errors.ValidationError) {
            span.setAttribute('rejection', RULE_REJECTIONS.get(err.code) ?? 'invalid');
          }
          throw err;
        }
      });
    },
  };
}
