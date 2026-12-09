import { z } from 'zod';
import { browseResponse, datetime, id, resourceResponse } from '../response';

const count = z.number().int().nonnegative();

/**
 * Whether a post went out as an email: the email and its status. `failed` means sending stopped
 * before every batch went out, so part of the audience may have received it.
 */
export const emailStatus = z.strictObject({
  id,
  post_id: id,
  status: z.enum(['pending', 'submitting', 'submitted', 'failed']),
});

/**
 * How an email's sending went: its counts and timestamps, and whether opens, clicks and feedback
 * were tracked, without which a count of zero can't be told from one never taken.
 */
export const emailDelivery = z.strictObject({
  email_count: count,
  csd_email_count: count.nullable(),
  delivered_count: count,
  opened_count: count,
  failed_count: count,
  track_opens: z.boolean(),
  track_clicks: z.boolean(),
  feedback_enabled: z.boolean(),
  submitted_at: datetime,
  created_at: datetime,
  updated_at: datetime.nullable(),
});

/**
 * What an email said and who it went to: its sender, subject, content and recipient filter. Its
 * error fields are here too, as `error` is free text from the email provider.
 */
export const emailContent = z.strictObject({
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
  newsletter_id: id.nullable(),
});

/** An email as the Admin API returns it, alone or under the post it was sent for. */
export const record = emailStatus.extend(emailDelivery.shape).extend(emailContent.shape);

export const responses = {
  browse: browseResponse('emails', record),
  read: resourceResponse('emails', record),
  retry: resourceResponse('emails', record),
};

export type EmailRecord = z.output<typeof record>;
export type EmailsBrowseResponse = z.output<typeof responses.browse>;
/** The body of a `read` or `retry` response. */
export type EmailResponse = z.output<typeof responses.read>;
