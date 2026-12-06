import { z } from 'zod';
import { settingMeta } from '../meta';

export const core = {
  invite_emails_limit_usage: z.record(z.string(), z.unknown()).nullable().default(null),
  last_mentions_report_email_timestamp: z.number().nullable().default(null),
  db_hash: z.string().nullable().default(null),
  next_update_check: z.number().nullable().default(null),
  notifications: z.array(z.unknown()).default([]),
  version_notifications: z.array(z.unknown()).default([]),
  admin_session_secret: z.string().nullable().default(null),
  theme_session_secret: z.string().nullable().default(null),
  ghost_public_key: z.string().nullable().default(null),
  ghost_private_key: z.string().nullable().default(null),
  ghost_next_private_key: z.string().nullable().default(null),
  ghost_previous_public_key: z.string().nullable().default(null),
  members_public_key: z.string().nullable().default(null),
  members_private_key: z.string().nullable().default(null),
  members_next_private_key: z.string().nullable().default(null),
  members_previous_public_key: z.string().nullable().default(null),
  members_email_auth_secret: z.string().nullable().default(null),
  members_stripe_webhook_id: z.string().nullable().default(null),
  members_stripe_webhook_secret: z.string().nullable().default(null),
  members_otc_secret: z.string().nullable().default(null),
  machine_payments_secret: z.string().nullable().default(null),
  machine_payments_deposit_address: z.string().nullable().default(null),
  site_uuid: z.string().nullable().default(null).register(settingMeta, { flags: 'PUBLIC,RO' }),
};
