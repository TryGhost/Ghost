import { z } from 'zod';
import type { Reader } from './reader';

const Permission = z.strictObject({
  action_type: z.string(),
  object_type: z.string(),
  object_id: z.null(),
});

const Role = z.strictObject({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
  permissions: z.array(Permission).optional(),
});

/** A staff user as the Content API returns them. */
export const PublicUser = z.strictObject({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  profile_image: z.string().nullable(),
  cover_image: z.string().nullable(),
  bio: z.string().nullable(),
  website: z.string().nullable(),
  location: z.string().nullable(),
  facebook: z.string().nullable(),
  twitter: z.string().nullable(),
  threads: z.string().nullable(),
  bluesky: z.string().nullable(),
  mastodon: z.string().nullable(),
  tiktok: z.string().nullable(),
  youtube: z.string().nullable(),
  instagram: z.string().nullable(),
  linkedin: z.string().nullable(),
  meta_title: z.string().nullable(),
  meta_description: z.string().nullable(),
  url: z.string(),
  count: z.strictObject({ posts: z.number().int() }).optional(),
});

/** A staff user as the Admin API returns them. */
export const AdminUser = PublicUser.extend({
  email: z.string(),
  status: z.string(),
  accessibility: z.string().nullable(),
  tour: z.string().nullable(),
  last_seen: z.iso.datetime().nullable(),
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
  comment_notifications: z.boolean(),
  free_member_signup_notification: z.boolean(),
  paid_subscription_started_notification: z.boolean(),
  paid_subscription_canceled_notification: z.boolean(),
  mention_notifications: z.boolean(),
  recommendation_notifications: z.boolean(),
  milestone_notifications: z.boolean(),
  donation_notifications: z.boolean(),
  gift_subscription_notifications: z.boolean(),
  roles: z.array(Role).optional(),
  permissions: z.array(Permission).optional(),
});

/** A staff user as the reader receives them. */
export function userSchema(reader: Reader) {
  return reader.api === 'content' ? PublicUser : AdminUser;
}
