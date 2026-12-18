import { z } from 'zod';

/**
 * Read once, by the parent app, which adds the query parameter filter when
 * `enabled` is truthy. defaults.json sets it, so it is present.
 *
 * Closed: that reader reads only `enabled`.
 */
export const queryParameterFiltering = z
  .object({
    enabled: z.boolean().meta({
      description:
        'Whether Ghost drops query parameters it does not recognise from site and Content API requests.',
    }),
  })
  .meta({ description: 'Filtering of request query parameters.' });
