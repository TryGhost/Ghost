import { z } from 'zod';
import { defineEvent, type EventPayload } from '#support/events';

/** A member opened a tracked link, such as one in a newsletter or an automation email. */
export const MemberLinkClickEvent = defineEvent({
  name: 'member.link_clicked',
  schema: z.object({
    memberId: z.string(),
    /** The member's `last_seen_at` when the click was saved. */
    memberLastSeenAt: z.date().nullable(),
    linkId: z.string(),
    timestamp: z.date(),
  }),
});

export type MemberLinkClickEventPayload = EventPayload<typeof MemberLinkClickEvent>;
