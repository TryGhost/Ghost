import { z } from 'zod';
import { settingMeta } from '../meta';

export const members = {
  default_content_visibility: z
    .string()
    .default('public')
    .register(settingMeta, { editable: true }),
  default_content_visibility_tiers: z
    .array(z.string())
    .default([])
    .register(settingMeta, { editable: true }),
  members_signup_access: z
    .enum(['all', 'paid', 'invite', 'none'])
    .default('all')
    .register(settingMeta, { editable: true }),
  members_support_address: z
    .string()
    .default('noreply')
    .register(settingMeta, { flags: 'PUBLIC,RO', editable: true }),
  stripe_billing_portal_configuration_id: z.string().nullable().default(null),
  stripe_secret_key: z.string().nullable().default(null).register(settingMeta, { editable: true }),
  stripe_publishable_key: z
    .string()
    .nullable()
    .default(null)
    .register(settingMeta, { editable: true }),
  stripe_plans: z.array(z.unknown()).default([]),
  stripe_connect_publishable_key: z.string().nullable().default(null),
  stripe_connect_secret_key: z.string().nullable().default(null),
  stripe_connect_livemode: z.boolean().nullable().default(null),
  stripe_connect_display_name: z.string().nullable().default(null),
  stripe_connect_account_id: z.string().nullable().default(null),
  members_monthly_price_id: z.string().nullable().default(null),
  members_yearly_price_id: z.string().nullable().default(null),
  members_track_sources: z.boolean().default(true).register(settingMeta, { editable: true }),
  blocked_email_domains: z.array(z.string()).default([]).register(settingMeta, { editable: true }),
};
