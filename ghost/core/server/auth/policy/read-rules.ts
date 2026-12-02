/**
 * One resource type's read rule. Staff read every field except the hidden ones; a restricted
 * caller reads only the fields on its own list, so a new field reaches it only once listed.
 */
export interface ReadRule {
  /** Fields hidden from every caller, staff included */
  hidden: readonly string[];
  /** The fields the Content API returns to the public */
  content: readonly string[];
}

/**
 * The types of resource a response can hold. Only `user` has a rule so far; the others are named
 * so that a response can be followed through them to the users they hold.
 */
export type ResourceType = 'user' | 'post' | 'page' | 'post_revision';

/**
 * The read rules, by resource type. Every field of a type without a rule is readable.
 *
 * The rules are data, with literal field names, and depend only on the caller and the resource
 * type, never on the record. That lets the response projection and a filter or sort check ask the
 * same question.
 */
export const READ_RULES = {
  user: {
    hidden: ['password', 'visibility', 'locale'],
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
  },
} as const satisfies Partial<Record<ResourceType, ReadRule>>;

/** Who a response is for. */
export interface Reader {
  /** True on the Content API, which returns the public fields whoever is calling */
  contentApi: boolean;
}

interface FieldSets {
  hidden: ReadonlySet<string>;
  content: ReadonlySet<string>;
}

const fieldSets = new Map<string, FieldSets>(
  Object.entries(READ_RULES).map(([resourceType, rule]) => [
    resourceType,
    { hidden: new Set(rule.hidden), content: new Set(rule.content) },
  ]),
);

/** Whether the reader may read a field of a resource type. */
export function canRead(reader: Reader, resourceType: ResourceType, field: string): boolean {
  const sets = fieldSets.get(resourceType);

  if (!sets) {
    return true;
  }

  if (sets.hidden.has(field)) {
    return false;
  }

  return reader.contentApi ? sets.content.has(field) : true;
}
