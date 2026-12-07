import errors from '@tryghost/errors';
import type { Span, Tracer } from '../../lib/tracing/tracer';
import { SegmentError, SegmentNotFoundError } from './errors';
import type { SegmentData } from './models';

// The span names and attribute names for segments, which dashboards query. The service reports
// what happened, and this module decides how it is recorded.

export type SegmentRejection =
  | 'not_found'
  | 'name_taken'
  | 'slug_changed'
  | 'slug_taken'
  | 'slug_unusable'
  | 'no_free_slug'
  | 'order_out_of_date'
  | 'in_use'
  | 'invalid';

/** What a command that changes a segment reports. */
export interface SegmentChangeAttempt {
  /** Call when the change succeeds without writing, because the segment already matches it. */
  unchanged(): void;
  editing(previous: SegmentData, next: SegmentData): void;
}

/** The name of the span for each command that changes a segment. */
const CHANGE_SPANS = {
  add: 'segments.add',
  edit: 'segments.edit',
  reorder: 'segments.reorder',
  delete: 'segments.delete',
} as const;

/** The name of the span for each read the Admin API asks for. */
const READ_SPANS = {
  browse: 'segments.browse',
  read: 'segments.read',
} as const;

function recordRejection(span: Span, err: unknown) {
  if (err instanceof SegmentError || err instanceof SegmentNotFoundError) {
    span.setAttribute('rejection', err.reason);
  } else if (err instanceof errors.ValidationError) {
    span.setAttribute('rejection', 'invalid');
  }
}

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
            editing(previous, next) {
              if (previous.name !== next.name) {
                span.setAttribute('renamed', true);
              }
              if (previous.filter !== next.filter) {
                span.setAttribute('conditions_changed', true);
              }
            },
          });
        } catch (err) {
          recordRejection(span, err);
          throw err;
        }
      });
    },

    /** Records one span for each read of segments the Admin API asks for. */
    read<Result>(query: keyof typeof READ_SPANS, run: () => Promise<Result>): Promise<Result> {
      return tracer.track(READ_SPANS[query], async (span) => {
        try {
          return await run();
        } catch (err) {
          recordRejection(span, err);
          throw err;
        }
      });
    },
  };
}
