import { z } from 'zod';
import { settingMeta } from '../meta';

export const email = {
  mailgun_domain: z.string().nullable().default(null).register(settingMeta, { editable: true }),
  mailgun_api_key: z.string().nullable().default(null).register(settingMeta, { editable: true }),
  mailgun_base_url: z.string().nullable().default(null).register(settingMeta, { editable: true }),
  email_track_opens: z.boolean().default(true).register(settingMeta, { editable: true }),
  email_track_clicks: z.boolean().default(true).register(settingMeta, { editable: true }),
  email_verification_required: z.boolean().default(false).register(settingMeta, { flags: 'RO' }),
};
