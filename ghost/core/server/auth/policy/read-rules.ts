import { z } from 'zod';
import type { Capabilities, Capability } from './capabilities';
import { missingScope } from './scopes';

/**
 * The types of resource a response can hold. Only `user` has a rule so far; the others are named
 * so that a response can be followed through them to the users they hold.
 */
export type ResourceType = 'user' | 'post' | 'page' | 'post_revision';

/**
 * Fields of a resource type that share an audience, with their types, and who reads them. A
 * reader reads a field only through a group that holds it, so any field not in a group reaches
 * no one.
 */
export interface ReadGroup {
  fields: z.ZodObject;
  /** Set when the Content API returns the group */
  content?: true;
  /**
   * Who on the Admin API reads the group: anyone who reached the resource, or only a reader
   * whose scopes hold this key. Unset when the Admin API never returns the group.
   */
  admin?: 'anyone' | Capability;
}

/** Who a response is for: the surface it is served on and, on the Admin API, the caller's scopes. */
export type Reader = { surface: 'content' } | { surface: 'admin'; scopes: Capabilities['scopes'] };

const nullableString = z.string().nullable();

const permission = z.strictObject({
  action_type: z.string(),
  object_type: z.string(),
  object_id: z.null(),
});

const role = z.strictObject({
  id: z.string(),
  name: z.string(),
  description: nullableString,
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
  permissions: z.array(permission).optional(),
});

/**
 * The read rules: each resource type's response, as groups of fields. Every field of a type
 * without a rule is readable.
 *
 * A rule depends only on the reader and the resource type, never on the record, so the response
 * projection and a filter or sort check can ask the same question.
 */
export const READ_RULES = {
  user: {
    profile: {
      content: true,
      admin: 'anyone',
      fields: z.object({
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
        // A post revision's author has no URL
        url: z.string().optional(),
        count: z.strictObject({ posts: z.number().int() }).optional(),
      }),
    },
    account: {
      admin: 'anyone',
      fields: z.object({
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
        roles: z.array(role).optional(),
        permissions: z.array(permission).optional(),
      }),
    },
  },
} as const satisfies Partial<Record<ResourceType, Readonly<Record<string, ReadGroup>>>>;

type Rule = Readonly<Record<string, ReadGroup>>;

const rules: Partial<Record<string, Rule>> = READ_RULES;

/** Whether the reader reads the group. */
export function readsGroup(reader: Reader, group: ReadGroup): boolean {
  if (reader.surface === 'content') {
    return group.content === true;
  }
  switch (group.admin) {
    case undefined:
      return false;
    case 'anyone':
      return true;
    default:
      return missingScope(reader.scopes, [group.admin]) === undefined;
  }
}

// Each field sits in one group, so a field's group is found by its name
const groupsByField = new Map(
  Object.entries(rules).map(([resourceType, rule]) => [
    resourceType,
    new Map(
      Object.values(rule ?? {}).flatMap((group) =>
        Object.keys(group.fields.shape).map((field) => [field, group] as const),
      ),
    ),
  ]),
);

/** Whether the reader may read a field of a resource type. */
export function canRead(reader: Reader, resourceType: ResourceType, field: string): boolean {
  const groups = groupsByField.get(resourceType);

  if (!groups) {
    return true;
  }

  const group = groups.get(field);
  return group !== undefined && readsGroup(reader, group);
}

/**
 * The response schema of a resource type for the reader: every field of the groups it reads.
 * Unknown keys fail to parse, so the schema describes the whole of what the reader is sent.
 */
export function readSchema(reader: Reader, resourceType: keyof typeof READ_RULES): z.ZodObject {
  const shapes = Object.values<ReadGroup>(READ_RULES[resourceType])
    .filter((group) => readsGroup(reader, group))
    .map((group) => group.fields.shape);

  return z.strictObject(Object.assign({}, ...shapes));
}
