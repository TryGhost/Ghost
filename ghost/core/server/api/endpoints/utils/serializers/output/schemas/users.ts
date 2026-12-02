import { z } from 'zod';
import type { Reader } from './reader';

const nullableString = z.string().nullable();

const Permission = z.strictObject({
  action_type: z.string(),
  object_type: z.string(),
  object_id: z.null(),
});

const Role = z.strictObject({
  id: z.string(),
  name: z.string(),
  description: nullableString,
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
  permissions: z.array(Permission).optional(),
});

/** A staff user as the Content API returns them: their public author profile. */
export const UserProfile = z.strictObject({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  profile_image: nullableString,
  cover_image: nullableString,
  bio: nullableString,
  website: nullableString,
  location: nullableString,
  facebook: nullableString,
  twitter: nullableString,
  threads: nullableString,
  bluesky: nullableString,
  mastodon: nullableString,
  tiktok: nullableString,
  youtube: nullableString,
  instagram: nullableString,
  linkedin: nullableString,
  meta_title: nullableString,
  meta_description: nullableString,
  url: z.string(),
  count: z.strictObject({ posts: z.number().int() }).optional(),
});

/** A staff user as the Admin API returns them: their profile and their account. */
export const UserAccount = UserProfile.extend({
  email: z.string(),
  status: z.string(),
  accessibility: nullableString,
  tour: nullableString,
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
  return reader.api === 'content' ? UserProfile : UserAccount;
}
