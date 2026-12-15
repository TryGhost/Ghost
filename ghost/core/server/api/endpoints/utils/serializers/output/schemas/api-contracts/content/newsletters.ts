import { z } from 'zod';
import { browseResponse, datetime, id } from '../response';

/** A newsletter as the Content API returns it. */
export const record = z.strictObject({
  id,
  uuid: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  slug: z.string(),
  sender_email: z.string().nullable(),
  subscribe_on_signup: z.boolean(),
  visibility: z.string(),
  sort_order: z.number().int().nonnegative(),
  created_at: datetime,
  updated_at: datetime.nullable(),
});

export const responses = {
  browse: browseResponse('newsletters', record),
};

export type NewsletterRecord = z.output<typeof record>;
export type NewslettersBrowseResponse = z.output<typeof responses.browse>;
