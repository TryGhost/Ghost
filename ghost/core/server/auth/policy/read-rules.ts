/**
 * One resource type's read rule: the fields each kind of caller may read in a response. The
 * projection removes any field not on a list, so a new field stays hidden until someone lists it.
 */
export interface ReadRule {
  /** Columns hidden from every caller, named so that every column of the table is accounted for */
  withheld: readonly string[];
  /** What the Content API returns to the public */
  content: readonly string[];
  /** What the Admin API returns to staff users and integrations */
  staff: readonly string[];
}

/**
 * The types of resource a response can hold. Only `user` has a rule so far; the others are named
 * so that a response can be followed through them to the users they hold.
 */
export type ResourceType = 'user' | 'post' | 'page' | 'post_revision';

/**
 * The read rules, by resource type. A type without a rule is not filtered.
 *
 * The rules are data, with literal field names, and a list depends only on the caller and the
 * resource type, never on the record. That lets the response projection and a filter or sort
 * check read the same lists.
 */
export const READ_RULES = {
  user: {
    withheld: ['password', 'visibility', 'locale'],
    content: [
      'id',
      'name',
      'slug',
      'profile_image',
      'cover_image',
      'bio',
      'website',
      'location',
      'facebook',
      'twitter',
      'threads',
      'bluesky',
      'mastodon',
      'tiktok',
      'youtube',
      'instagram',
      'linkedin',
      'meta_title',
      'meta_description',
      'url',
      'count',
    ],
    staff: [
      'id',
      'name',
      'slug',
      'email',
      'profile_image',
      'cover_image',
      'bio',
      'website',
      'location',
      'facebook',
      'twitter',
      'threads',
      'bluesky',
      'mastodon',
      'tiktok',
      'youtube',
      'instagram',
      'linkedin',
      'accessibility',
      'status',
      'meta_title',
      'meta_description',
      'tour',
      'last_seen',
      'comment_notifications',
      'free_member_signup_notification',
      'paid_subscription_started_notification',
      'paid_subscription_canceled_notification',
      'mention_notifications',
      'recommendation_notifications',
      'milestone_notifications',
      'donation_notifications',
      'gift_subscription_notifications',
      'created_at',
      'updated_at',
      'url',
      'roles',
      'permissions',
      'count',
    ],
  },
} as const satisfies Partial<Record<ResourceType, ReadRule>>;

type ReadList = 'content' | 'staff';

/** Who a response is for. */
export interface Reader {
  /** True on the Content API, which returns the public lists whoever is calling */
  contentApi: boolean;
}

const fieldSets = new Map<string, Record<ReadList, ReadonlySet<string>>>(
  Object.entries(READ_RULES).map(([resourceType, rule]) => [
    resourceType,
    { content: new Set(rule.content), staff: new Set(rule.staff) },
  ]),
);

function listFor(reader: Reader): ReadList {
  return reader.contentApi ? 'content' : 'staff';
}

/** The fields of a resource type the reader may read, or `undefined` when the type has no rule. */
export function readableFields(
  reader: Reader,
  resourceType: ResourceType,
): ReadonlySet<string> | undefined {
  return fieldSets.get(resourceType)?.[listFor(reader)];
}
