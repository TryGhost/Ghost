import errors from '@tryghost/errors';
import type { z } from 'zod';

export function validationError(channel: 'options' | 'body' | 'data', { issues }: z.ZodError) {
  return new errors.ValidationError({
    message: `Validation failed for ${channel}.`,
    property: [channel, ...(issues[0]?.path ?? [])].join('.'),
    errorDetails: issues.map((issue) => ({
      ...issue,
      path: [channel, ...issue.path],
    })),
  });
}
