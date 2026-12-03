import { z } from 'zod';
import { browseResponse, datetime, id, resourceResponse } from '../response';

const count = z.number().int().nonnegative();

/** How an email's sending went: its status, counts and timestamps. */
export const emailDelivery = z.strictObject({
  status: z.enum(['pending', 'submitting', 'submitted', 'failed']),
  email_count: count,
  csd_email_count: count.nullable(),
  delivered_count: count,
  opened_count: count,
  failed_count: count,
  submitted_at: datetime,
  created_at: datetime,
  updated_at: datetime.nullable(),
});

/** An email as the Admin API returns it, alone or under the post it was sent for. */
export const record = emailDelivery.extend({
  id,
  post_id: id,
  uuid: z.string(),
  recipient_filter: z.string(),
  error: z.string().nullable(),
  error_data: z.string().nullable(),
  subject: z.string().nullable(),
  from: z.string().nullable(),
  reply_to: z.string().nullable(),
  html: z.string().nullable(),
  plaintext: z.string().nullable(),
  source: z.string().nullable(),
  source_type: z.enum(['html', 'lexical', 'mobiledoc']),
  track_opens: z.boolean(),
  track_clicks: z.boolean(),
  feedback_enabled: z.boolean(),
  newsletter_id: id.nullable(),
});

export const responses = {
  browse: browseResponse('emails', record),
  read: resourceResponse('emails', record),
  retry: resourceResponse('emails', record),
};

export type EmailRecord = z.output<typeof record>;
export type EmailsBrowseResponse = z.output<typeof responses.browse>;
/** The body of a `read` or `retry` response. */
export type EmailResponse = z.output<typeof responses.read>;
