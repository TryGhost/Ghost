import { z } from 'zod';
import { navigationItem, settingMeta } from '../meta';

export const site = {
  title: z
    .string()
    .max(150)
    .default('Ghost')
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
  description: z
    .string()
    .max(200)
    .default('Thoughts, stories and ideas')
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
  heading_font: z.string().default('').register(settingMeta, { editable: true }),
  body_font: z.string().default('').register(settingMeta, { editable: true }),
  logo: z.string().default('').register(settingMeta, { editable: true }),
  cover_image: z
    .string()
    .default('https://static.ghost.org/v5.0.0/images/publication-cover.jpg')
    .register(settingMeta, { editable: true }),
  icon: z.string().default('').register(settingMeta, { editable: true }),
  accent_color: z
    .string()
    .min(1)
    .default('#FF1A75')
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
  locale: z.string().min(1).default('en').register(settingMeta, { editable: true }),
  timezone: z
    .string()
    .min(1)
    .default('Etc/UTC')
    .register(settingMeta, { editable: true, isTimezone: true }),
  codeinjection_head: z.string().default('').register(settingMeta, { editable: true }),
  codeinjection_foot: z.string().default('').register(settingMeta, { editable: true }),
  facebook: z.string().default('ghost').register(settingMeta, { editable: true }),
  twitter: z.string().default('@ghost').register(settingMeta, { editable: true }),
  threads: z
    .string()
    .nullable()
    .default(null)
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
  bluesky: z
    .string()
    .nullable()
    .default(null)
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
  mastodon: z
    .string()
    .nullable()
    .default(null)
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
  tiktok: z
    .string()
    .nullable()
    .default(null)
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
  youtube: z
    .string()
    .nullable()
    .default(null)
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
  instagram: z
    .string()
    .nullable()
    .default(null)
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
  linkedin: z
    .string()
    .nullable()
    .default(null)
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
  navigation: z
    .array(navigationItem)
    .default([
      { label: 'Home', url: '/' },
      { label: 'About', url: '/about/' },
    ])
    .register(settingMeta, { editable: true }),
  secondary_navigation: z
    .array(navigationItem)
    .default([{ label: 'Sign up', url: '#/portal/' }])
    .register(settingMeta, { editable: true }),
  llms_enabled: z.boolean().default(true).register(settingMeta, { editable: true }),
  machine_payments_enabled: z.boolean().default(false).register(settingMeta, { editable: true }),
  machine_payments_currency: z
    .string()
    .nullable()
    .default(null)
    .register(settingMeta, { editable: true }),
  machine_payments_amount: z.number().default(100).register(settingMeta, { editable: true }),
  machine_payments_stripe_profile_id: z
    .string()
    .nullable()
    .default(null)
    .register(settingMeta, { editable: true }),
  meta_title: z
    .string()
    .max(300)
    .nullable()
    .default(null)
    .register(settingMeta, { editable: true }),
  meta_description: z
    .string()
    .max(500)
    .nullable()
    .default(null)
    .register(settingMeta, { editable: true }),
  og_image: z.string().max(2000).nullable().default(null).register(settingMeta, { editable: true }),
  og_title: z.string().max(300).nullable().default(null).register(settingMeta, { editable: true }),
  og_description: z
    .string()
    .max(300)
    .nullable()
    .default(null)
    .register(settingMeta, { editable: true }),
  twitter_image: z
    .string()
    .max(2000)
    .nullable()
    .default(null)
    .register(settingMeta, { editable: true }),
  twitter_title: z
    .string()
    .max(300)
    .nullable()
    .default(null)
    .register(settingMeta, { editable: true }),
  twitter_description: z
    .string()
    .max(300)
    .nullable()
    .default(null)
    .register(settingMeta, { editable: true }),
};
