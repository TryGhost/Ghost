import { JSONError } from '@tryghost/admin-x-framework/errors';
import { z } from 'zod';

// A write a validation rule rejected, such as a name another segment has: it names the field,
// and its `context` is written for a publisher.
const RuleRejection = z.object({
  type: z.literal('ValidationError'),
  context: z.string().min(1),
  property: z.string().min(1),
  details: z.null().optional(),
});

/** What a failed save shows, and whether the failure should be reported. */
export function segmentWriteFailure(error: unknown): { message: string; report: boolean } {
  const status = error instanceof JSONError ? error.response?.status : undefined;

  if (status === 403) {
    return { message: 'You do not have permission to change segments', report: false };
  }

  if (status === 422 && error instanceof JSONError) {
    const rejection = RuleRejection.safeParse(error.data?.errors?.[0]);
    if (rejection.success) {
      return { message: rejection.data.context, report: false };
    }
  }

  return { message: 'Failed to save segment', report: true };
}
