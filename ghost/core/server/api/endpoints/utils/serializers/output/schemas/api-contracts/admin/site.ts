import { z } from 'zod';

/** The site's public details, which the Admin API and the Members API return to any caller. */
export const record = z.strictObject({
  title: z.string().nullable(),
  description: z.string().nullable(),
  logo: z.string().nullable(),
  icon: z.string().nullable(),
  cover_image: z.string().nullable(),
  accent_color: z.string().nullable(),
  locale: z.string(),
  timezone: z.string(),
  url: z.string(),
  version: z.string(),
  allow_external_signup: z.boolean(),
  sentry_dsn: z.string().optional(),
  sentry_env: z.string().optional(),
  site_uuid: z.string(),
  /** How staff sign in; the Admin API only, never the Members API */
  auth: z
    .strictObject({
      engine: z.enum(['legacy', 'better-auth']),
      client: z.enum(['better-auth', 'ghost']),
      methods: z.strictObject({
        sso: z.strictObject({
          enabled: z.boolean(),
          required: z.boolean(),
          recovery: z.boolean(),
        }),
        totp: z.boolean(),
      }),
    })
    .optional(),
});

export const responses = {
  read: z.strictObject({ site: record }),
  readAdmin: z.strictObject({ site: record }),
};

export type SiteRecord = z.output<typeof record>;
export type SiteResponse = z.output<typeof responses.read>;
