import { z } from 'zod';
import { settingMeta } from '../meta';

export const portal = {
  portal_name: z.boolean().default(true).register(settingMeta, { editable: true }),
  portal_button: z.boolean().default(false).register(settingMeta, { editable: true }),
  portal_plans: z.array(z.string()).default(['free']).register(settingMeta, { editable: true }),
  portal_default_plan: z
    .enum(['yearly', 'monthly'])
    .default('yearly')
    .register(settingMeta, { editable: true }),
  portal_products: z.array(z.unknown()).default([]),
  portal_button_style: z
    .enum(['text-only', 'icon-and-text', 'icon-only'])
    .default('icon-and-text')
    .register(settingMeta, { editable: true }),
  portal_button_icon: z.string().nullable().default(null).register(settingMeta, { editable: true }),
  portal_button_signup_text: z
    .string()
    .default('Subscribe')
    .register(settingMeta, { editable: true }),
  portal_signup_terms_html: z
    .string()
    .nullable()
    .default(null)
    .register(settingMeta, { editable: true }),
  portal_signup_checkbox_required: z
    .boolean()
    .default(false)
    .register(settingMeta, { editable: true }),
  portal_signup_gift_promotion: z.boolean().default(true).register(settingMeta, { editable: true }),
  portal_account_gift_promotion: z
    .boolean()
    .default(true)
    .register(settingMeta, { editable: true }),
};
