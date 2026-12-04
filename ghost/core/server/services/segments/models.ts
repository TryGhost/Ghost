import errors from '@tryghost/errors';
import { z } from 'zod';
import type { ActionVerb } from '../../lib/action-log/kinds';
import { maxBytes } from '../../lib/db-types/text';
import {
  type Condition,
  type ParsedFilter,
  WITHHELD_FIELDS,
  never,
  parseCondition,
  parseFilter,
} from '../../lib/filters';
import { slugSchema } from '../../lib/slug';

/** What identifies a segment in the API. Callers treat it as opaque. */
export const SegmentId = z.string().brand('SegmentId');
export type SegmentId = z.infer<typeof SegmentId>;

/** The members filter key that names a segment. */
export const SEGMENT_KEY = 'segment';

/** The most characters a segment's slug can have, which is what the table's column holds. */
export const MAX_SLUG_LENGTH = 191;

/**
 * A segment's slug, which a members filter names the segment by, as in `segment:all-paid`: a
 * readable name in words of lowercase letters and digits joined by single hyphens, no longer than
 * the table's column holds. A segment gets the slug the caller that adds it gives, when a filter
 * can name a segment by that slug and no other segment has it, and otherwise one the server mints
 * from its name. The slug doesn't change after that.
 *
 * This reads a hyphen slug, in the format the slug minting module defines, that fits the column:
 * what a stored slug, a slug a request gives and a slug a filter names are held to. A slug the
 * server mints, and a slug a caller gives a new segment, also has to satisfy `readsBackInFilter`.
 */
export const SegmentSlug = z
  .string({ error: 'Slug must be a string' })
  .max(MAX_SLUG_LENGTH, { error: `Slug cannot be longer than ${MAX_SLUG_LENGTH} characters` })
  .pipe(slugSchema('-', 'Slug'));
export type SegmentSlug = z.infer<typeof SegmentSlug>;

/**
 * Whether the filter parser reads `slug` back as itself when a members filter holds it without
 * quotes, as `segment:<slug>`, as it reads a label's slug. The parser reads some text without
 * quotes as something else, such as `2024` as a number, `null` as no value and `now-1d` as a
 * date, so this asks the parser rather than listing them. A slug is checked when it is minted and
 * when a caller gives one to a new segment, not when a stored slug is read: a later change to the
 * parser then can't make a stored segment unreadable.
 */
export function readsBackInFilter(slug: SegmentSlug): boolean {
  try {
    const parsed = parseFilter(`${SEGMENT_KEY}:${slug}`);
    return Object.keys(parsed).length === 1 && parsed[SEGMENT_KEY] === slug;
  } catch {
    return false;
  }
}

/** The most characters a segment's name can have, counted after trimming. */
export const MAX_NAME_LENGTH = 191;

/** A segment's name as a request gives it: trimmed, not empty, and not too long. */
export const SegmentName = z
  .string({ error: 'Name must be a string' })
  .trim()
  .min(1, { error: 'Name cannot be empty' })
  .refine((name) => [...name].length <= MAX_NAME_LENGTH, {
    error: `Name cannot be longer than ${MAX_NAME_LENGTH} characters`,
  })
  .brand('SegmentName');
export type SegmentName = z.infer<typeof SegmentName>;

/** A name as names are compared: ignoring case and surrounding whitespace. */
export const normalizeName = (name: string) => name.trim().toLowerCase();

/** The most bytes a segment's filter can have, which is what the table's text column holds. */
export const MAX_FILTER_BYTES = 65535;

// Only plain objects and arrays are walked. A RegExp or a Date is a value and stays as it is.
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

/** Calls `visit` with the value of every `segment` statement in a parsed filter. */
export function eachSegmentStatement(node: unknown, visit: (value: unknown) => void): void {
  if (Array.isArray(node)) {
    node.forEach((child) => eachSegmentStatement(child, visit));
    return;
  }
  if (!isPlainObject(node)) {
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === SEGMENT_KEY) {
      visit(value);
    } else {
      eachSegmentStatement(value, visit);
    }
  }
}

/** Whether a parsed filter names a segment anywhere. */
export function namesSegment(filter: ParsedFilter): boolean {
  let found = false;
  eachSegmentStatement(filter, () => {
    found = true;
  });
  return found;
}

/** Whether `filter` is filter text that names a segment. Text that doesn't parse names none. */
export function filterNamesSegment(filter: string): boolean {
  try {
    return namesSegment(parseFilter(filter));
  } catch {
    return false;
  }
}

const ValidSegmentFilter = z
  .custom<{ text: string; condition: Condition }>()
  .brand('ValidSegmentFilter');
export type ValidSegmentFilter = z.infer<typeof ValidSegmentFilter>;

/**
 * The NQL filter that selects a segment's members, as a request gives it and an import reads it:
 * text that isn't empty and fits the column. It isn't checked against the members' fields, so
 * any filter Admin can save is accepted.
 */
export const SegmentFilter = z.codec(
  z
    .string({ error: 'Filter must be a string' })
    .min(1, { error: 'Filter cannot be empty' })
    .refine(maxBytes(MAX_FILTER_BYTES), {
      error: `Filter cannot be longer than ${MAX_FILTER_BYTES} bytes`,
    }),
  ValidSegmentFilter,
  {
    decode: (text, payload) => {
      let condition: Condition;
      try {
        condition = parseCondition(text);
      } catch {
        payload.issues.push({
          code: 'custom',
          input: text,
          message: "A segment's filter is not valid NQL.",
        });
        return z.NEVER;
      }
      // A segment's filter can't name a segment, so a filter is expanded once and never recurses
      if (namesSegment(condition.node)) {
        payload.issues.push({
          code: 'custom',
          input: text,
          message: "A segment's filter cannot name another segment.",
        });
        return z.NEVER;
      }
      try {
        never(WITHHELD_FIELDS)(condition.node, {});
      } catch {
        payload.issues.push({
          code: 'custom',
          input: text,
          message: `A segment's filter cannot filter by ${WITHHELD_FIELDS.join(', ')}.`,
        });
        return z.NEVER;
      }
      return { text, condition };
    },
    encode: (filter) => filter.text,
  },
);

/**
 * The staff user who made a change in a segment's history. The name is null once the user has
 * been deleted.
 */
const HistoryActor = z.object({ id: z.string(), name: z.string().nullable() });

/** The actions History records for a segment that a segment's history lists. */
export const SEGMENT_HISTORY_EVENTS = [
  'added',
  'edited',
] as const satisfies readonly ActionVerb<'segment'>[];

/**
 * An action History records for a segment: its addition, or an edit of its name or of its filter,
 * which are one entry each even when one edit changes both.
 */
export const SegmentHistoryEntry = z.object({
  id: z.string(),
  event: z.enum(SEGMENT_HISTORY_EVENTS),
  actor: HistoryActor,
  created_at: z.date(),
});
export type SegmentHistoryEntry = z.infer<typeof SegmentHistoryEntry>;

export const SegmentUsagePost = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  published_at: z.date().nullable(),
});
export type SegmentUsagePost = z.infer<typeof SegmentUsagePost>;

/** An active automation that starts when members enter the segment. */
export const SegmentUsageAutomation = z.object({ id: z.string(), name: z.string() });
export type SegmentUsageAutomation = z.infer<typeof SegmentUsageAutomation>;

export const SegmentUsage = z.object({
  posts: z.array(SegmentUsagePost),
  automations: z.array(SegmentUsageAutomation),
});
export type SegmentUsage = z.infer<typeof SegmentUsage>;

/** A named filter over members. */
export const SegmentData = z.object({
  id: z.string(),
  name: z.string({ error: 'Name must be a string' }),
  slug: z.string({ error: 'Slug must be a string' }),
  filter: z.string({ error: 'Filter must be a string' }),
  /**
   * When the segment was added, to the second. A segment moved from the saved views setting has
   * the time the migration that moved it ran, as the setting held no time for a view.
   */
  created_at: z.date(),
  /**
   * When the segment was last edited, to the second. It is `created_at` until the segment is
   * first edited, so a segment has been edited when this is later than `created_at`. This is when
   * its name or its filter last changed.
   */
  updated_at: z.date(),
  history: z.array(SegmentHistoryEntry).optional(),
  usage: SegmentUsage.optional(),
});
export type SegmentData = z.infer<typeof SegmentData>;

export const Segment = SegmentData.omit({ history: true, usage: true }).extend({
  id: SegmentId,
  name: SegmentName,
  slug: SegmentSlug,
  filter: SegmentFilter,
});
export type Segment = z.output<typeof Segment>;

export function decodeOrReject<Schema extends z.ZodType>(
  schema: Schema,
  data: z.input<Schema>,
  stored?: Pick<SegmentData, 'slug'>,
): z.output<Schema> {
  const result = z.safeDecode(schema, data);
  if (result.success) {
    return result.data;
  }
  const [issue] = result.error.issues;
  throw new errors.ValidationError({
    message: issue.message,
    property: issue.path.join('.'),
    context: stored && `Segment: ${stored.slug}`,
  });
}

/** What a read of a segment can include with it, by the name a request's `include` gives. */
export const SEGMENT_INCLUSIONS = ['history', 'usage'] as const;
export type SegmentInclusion = (typeof SEGMENT_INCLUSIONS)[number];

export const SEGMENT_LIST_INCLUSIONS = ['usage'] as const satisfies readonly SegmentInclusion[];
export type SegmentListInclusion = (typeof SEGMENT_LIST_INCLUSIONS)[number];
