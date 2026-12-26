import { z } from 'zod';
import { resourceResponse } from '../response';

/** A slug the Admin API generated for a resource's name. */
export const record = z.strictObject({ slug: z.string() });

export const responses = {
  generate: resourceResponse('slugs', record),
};

export type SlugRecord = z.output<typeof record>;
export type SlugResponse = z.output<typeof responses.generate>;
