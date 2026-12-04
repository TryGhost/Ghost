import { JSONError } from '@tryghost/admin-x-framework/errors';
import { z } from 'zod';

export type SegmentWrite = 'add' | 'edit' | 'delete';

const WRITE_FAILED: Record<SegmentWrite, string> = {
  add: 'Failed to save segment',
  edit: 'Failed to save segment',
  delete: 'Failed to delete segment',
};

const RULE_CODES = [
  'SEGMENT_NAME_TAKEN',
  'SEGMENT_SLUG_TAKEN',
  'SEGMENT_SLUG_UNUSABLE',
  'SEGMENT_NO_FREE_SLUG',
  'SEGMENT_IN_USE',
  'SEGMENT_IN_ACTIVE_AUTOMATION',
] as const;

const RULE_MESSAGES: Record<(typeof RULE_CODES)[number], string> = {
  SEGMENT_NAME_TAKEN: 'A segment with this name already exists',
  SEGMENT_SLUG_TAKEN: 'A segment with a name like this already exists',
  SEGMENT_SLUG_UNUSABLE: 'Choose a name with a letter in it',
  SEGMENT_NO_FREE_SLUG: 'Too many segments have a name like this. Choose another name',
  SEGMENT_IN_USE: 'A post waiting to be emailed uses this segment',
  SEGMENT_IN_ACTIVE_AUTOMATION: 'An active automation uses this segment. Turn it off first',
};

const RuleRejection = z.object({
  type: z.literal('ValidationError'),
  code: z.enum(RULE_CODES),
});

export interface SegmentWriteFailure {
  message: string;
  isGone: boolean;
  report: boolean;
}

export function segmentWriteFailure(error: unknown, write: SegmentWrite): SegmentWriteFailure {
  const status = error instanceof JSONError ? error.response?.status : undefined;

  if (status === 404 && write !== 'add') {
    return { message: 'This segment no longer exists', isGone: true, report: false };
  }

  if (status === 403) {
    return {
      message: 'You do not have permission to change segments',
      isGone: false,
      report: false,
    };
  }

  if (status === 422 && error instanceof JSONError) {
    const rejection = RuleRejection.safeParse(error.data?.errors?.[0]);
    if (rejection.success) {
      return { message: RULE_MESSAGES[rejection.data.code], isGone: false, report: false };
    }
  }

  return { message: WRITE_FAILED[write], isGone: false, report: true };
}
