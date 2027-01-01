import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { createMutation, createQuery, createQueryWithId } from '../utils/api/hooks';

// Types

/**
 * An addition of a segment, or an edit of its name or its filter, that History records, by the
 * staff user who made it. `actor.name` is null once the user has been deleted.
 */
const SegmentHistoryEntrySchema = z.object({
  id: z.string(),
  event: z.enum(['added', 'edited']),
  actor: z.object({ id: z.string(), name: z.string().nullable() }),
  created_at: z.string(),
});

const SegmentUsageSchema = z.object({
  posts: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      status: z.string(),
      published_at: z.string().nullable(),
    }),
  ),
  // The active automations the segment triggers. A server from before segment triggers doesn't
  // return it.
  automations: z.array(z.object({ id: z.string(), name: z.string() })).default([]),
});

/** A saved member view: a named member filter. `filter` is NQL; `id` is opaque. */
const SegmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  filter: z.string(),
  // When the segment was added and last edited, as ISO 8601 times. The segment has been edited
  // when `updated_at` is later.
  created_at: z.string(),
  updated_at: z.string(),
  // Newest first. Only a read with `include=history` returns it. Who added the segment is the actor of the `added` entry, which a segment from
  // an import or from before History recorded segments doesn't have, and who last edited it the
  // actor of the newest `edited` entry.
  history: z.array(SegmentHistoryEntrySchema).optional(),
  usage: SegmentUsageSchema.optional(),
});

const SegmentsResponseSchema = z.object({
  segments: z.array(SegmentSchema),
});

export type Segment = z.infer<typeof SegmentSchema>;
export type SegmentsResponseType = z.infer<typeof SegmentsResponseSchema>;

const parseSegmentsResponse = (data: unknown) => SegmentsResponseSchema.parse(data);

// Requests

const dataType = 'SegmentsResponseType';

const changedDataTypes = { dataType };

/**
 * A cached segments list with `change` applied. Each write also changes the cached list from its
 * response, so the screen shows the change as soon as the write returns rather than after the
 * refetch, which remains the truth.
 */
function changeCachedSegments(
  currentData: unknown,
  change: (segments: Segment[]) => Segment[],
): unknown {
  const current = SegmentsResponseSchema.safeParse(currentData);
  return current.success
    ? { ...current.data, segments: change(current.data.segments) }
    : currentData;
}

/** Every segment, in display order. */
export const useBrowseSegments = createQuery<SegmentsResponseType>({
  dataType,
  path: '/segments/',
  parseResponse: parseSegmentsResponse,
});

export const useReadSegmentUsage = createQueryWithId<SegmentsResponseType>({
  dataType,
  path: (id) => `/segments/${encodeURIComponent(id)}/`,
  defaultSearchParams: { include: 'usage' },
  parseResponse: parseSegmentsResponse,
});

/** Marks the cached segments list as out of date, so it is fetched again. */
export const useInvalidateSegments = () => {
  const queryClient = useQueryClient();

  return useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: [dataType] });
  }, [queryClient]);
};

/** Adds a segment after the existing ones. */
export const useAddSegment = createMutation<SegmentsResponseType, Pick<Segment, 'name' | 'filter'>>(
  {
    method: 'POST',
    path: () => '/segments/',
    body: ({ name, filter }) => ({ segments: [{ name, filter }] }),
    parseResponse: parseSegmentsResponse,
    invalidateQueries: changedDataTypes,
    updateQueries: {
      dataType,
      update: (newData, currentData) =>
        changeCachedSegments(currentData, (segments) => [
          ...segments.filter((segment) => !newData.segments.some(({ id }) => id === segment.id)),
          ...newData.segments,
        ]),
    },
  },
);

/** What an edit changes: a segment's name, its filter, or both. Its position stays as it is. */
export type SegmentEdit = Pick<Segment, 'id'> & Partial<Pick<Segment, 'name' | 'filter'>>;

/** Renames a segment or changes its filter. */
export const useEditSegment = createMutation<SegmentsResponseType, SegmentEdit>({
  method: 'PUT',
  path: ({ id }) => `/segments/${encodeURIComponent(id)}/`,
  body: ({ name, filter }) => ({ segments: [{ name, filter }] }),
  parseResponse: parseSegmentsResponse,
  invalidateQueries: changedDataTypes,
  updateQueries: {
    dataType,
    update: (newData, currentData) =>
      changeCachedSegments(currentData, (segments) =>
        segments.map((segment) => newData.segments.find(({ id }) => id === segment.id) ?? segment),
      ),
  },
});

export const useReorderSegments = createMutation<SegmentsResponseType, string[]>({
  method: 'PUT',
  path: () => '/segments/',
  body: (ids) => ({ segments: ids.map((id) => ({ id })) }),
  parseResponse: parseSegmentsResponse,
  updateQueries: {
    dataType,
    update: (newData) => newData,
  },
});

export const useDeleteSegment = createMutation<void, string>({
  method: 'DELETE',
  path: (id) => `/segments/${encodeURIComponent(id)}/`,
  invalidateQueries: changedDataTypes,
  updateQueries: {
    dataType,
    update: (_, currentData, deletedId) =>
      changeCachedSegments(currentData, (segments) =>
        segments.filter(({ id }) => id !== deletedId),
      ),
  },
});
