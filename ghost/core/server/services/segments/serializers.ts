import { z } from 'zod';
import { ObjectIdSchema } from '../../lib/db-types/object-id';
import {
  SEGMENT_INCLUSIONS,
  SEGMENT_LIST_INCLUSIONS,
  SegmentData,
  type SegmentHistoryEntry,
  type SegmentUsage,
  type SegmentUsageAutomation,
  type SegmentUsagePost,
} from './models';
import { NewSegment, SegmentEdit } from './service';

/** The segment a route names. A malformed id is rejected rather than looked up. */
export const SegmentRoute = z.object({ id: ObjectIdSchema });

function included<Inclusion extends string>(
  include: string | undefined,
  allowed: readonly Inclusion[],
): Inclusion[] {
  const names = include?.split(',').map((name) => name.trim().toLowerCase()) ?? [];
  return allowed.filter((inclusion) => names.includes(inclusion));
}

/**
 * A read of the segment a route names. `include=history` adds the segment's history, as it does
 * to a read of an app installation, `include=usage` adds the posts bound to the segment and the
 * active automations it triggers, and any other include is ignored.
 */
export const SegmentReadOptions = SegmentRoute.extend({ include: z.string().optional() }).transform(
  ({ id, include }) => ({ id, include: included(include, SEGMENT_INCLUSIONS) }),
);

export const SegmentBrowseOptions = z
  .object({ include: z.string().optional() })
  .transform(({ include }) => ({ include: included(include, SEGMENT_LIST_INCLUSIONS) }));

// A request can send a segment back as the API returned it, so the fields the server sets are
// accepted and dropped. Any other field the schema doesn't name is rejected. A field added to a
// segment that a request can't give fails to compile here until it is listed.
const readOnlyFields = {
  id: z.string().optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
  history: z.array(z.unknown()).optional(),
  usage: z.unknown().optional(),
} satisfies Record<Exclude<keyof SegmentData, keyof NewSegment>, z.ZodType>;

/** A new segment as a request sends it. Without a slug, the service mints one from the name. */
export const NewSegmentBody = z
  .strictObject({ ...readOnlyFields, ...NewSegment.shape })
  .transform(({ name, slug, filter }): NewSegment => ({ name, slug, filter }));

/**
 * A change to a segment as a request sends it. The name and the filter are each optional, and a
 * change that gives neither changes nothing. It can give the segment's own slug back, and the
 * service rejects any other.
 */
export const SegmentEditBody = z
  .strictObject({ ...readOnlyFields, ...SegmentEdit.shape })
  .transform(({ name, slug, filter }): SegmentEdit => ({ name, slug, filter }));

// Only each segment's id is read, so segments can be sent back as the API returns them.
export const SegmentOrderBody = z
  .object({ segments: z.array(z.object({ id: z.string({ error: 'Id must be a string' }) })) })
  .transform(({ segments }) => segments.map(({ id }) => id));

const HistoryEntryResource = z.object({
  id: z.string(),
  event: z.string(),
  actor: z.object({ id: z.string(), name: z.string().nullable() }),
  created_at: z.date(),
} satisfies Record<keyof SegmentHistoryEntry, z.ZodType>);

const UsagePostResource = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  published_at: z.date().nullable(),
} satisfies Record<keyof SegmentUsagePost, z.ZodType>);

const UsageAutomationResource = z.object({
  id: z.string(),
  name: z.string(),
} satisfies Record<keyof SegmentUsageAutomation, z.ZodType>);

const UsageResource = z.object({
  posts: z.array(UsagePostResource),
  automations: z.array(UsageAutomationResource),
} satisfies Record<keyof SegmentUsage, z.ZodType>);

// Names every field of a segment, so a field added to a segment fails to compile here until the
// response says whether to return it.
const SegmentResource = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  filter: z.string(),
  // Each is sent as an ISO 8601 time in UTC, as other resources' times are.
  created_at: z.date(),
  updated_at: z.date(),
  history: z.array(HistoryEntryResource).optional(),
  usage: UsageResource.optional(),
} satisfies Record<keyof SegmentData, z.ZodType>);
const SegmentsResponse = z.object({ segments: z.array(SegmentResource) });

export const toSegmentsResponse = z
  .array(SegmentData)
  .transform((segments): z.input<typeof SegmentsResponse> => ({ segments }))
  .pipe(SegmentsResponse);
