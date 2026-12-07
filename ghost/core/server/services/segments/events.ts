import { z } from 'zod';
import { defineEvent, type EventPayload } from '#support/events';
import { SegmentData } from './models';

// Each event carries the change the command made, as `changes.ts` declares it: the whole
// segment as it was, as it is now, or both.

export const SegmentAddedEvent = defineEvent({
  name: 'segment.added',
  transactional: true,
  schema: z.object({
    type: z.literal('SegmentAdded'),
    verb: z.literal('added'),
    next: SegmentData,
  }),
});

export type SegmentAddedEventPayload = EventPayload<typeof SegmentAddedEvent>;

export const SegmentEditedEvent = defineEvent({
  name: 'segment.edited',
  transactional: true,
  schema: z.object({
    type: z.literal('SegmentEdited'),
    verb: z.literal('edited'),
    previous: SegmentData,
    next: SegmentData,
  }),
});

export type SegmentEditedEventPayload = EventPayload<typeof SegmentEditedEvent>;

export const SegmentDeletedEvent = defineEvent({
  name: 'segment.deleted',
  transactional: true,
  schema: z.object({
    type: z.literal('SegmentDeleted'),
    verb: z.literal('deleted'),
    previous: SegmentData,
  }),
});

export type SegmentDeletedEventPayload = EventPayload<typeof SegmentDeletedEvent>;
