import { z } from 'zod';
import { browseResponse, datetime, id, resourceResponse } from '../response';

const count = z.number().int().nonnegative();

/**
 * The fields that show whether a post was sent as an email. `failed` means sending stopped before
 * every batch was sent, so some recipients may have received the email.
 */
export const emailStatus = z.strictObject({
  id,
  post_id: id,
  status: z.enum(['pending', 'submitting', 'submitted', 'failed']),
});

/**
 * An email's delivery stats: its counts and timestamps, and whether opens, clicks and feedback
 * were tracked. Without the tracking flags, a count of zero could mean no events or no tracking.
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
 * An email's content and recipients: its sender, subject, content and recipient filter. The error
 * fields are here too, because `error` is free text from the email provider.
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
