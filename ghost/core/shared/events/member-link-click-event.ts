import { z } from 'zod';
import { defineEvent, type EventPayload } from '#support/events';

/** A member opened a tracked link, such as one in a newsletter or an automation email. */
export const MemberLinkClickEvent = defineEvent({
  name: 'member.link_clicked',
  schema: z.object({
    memberId: z.string(),
    /** `last_seen_at` on the member looked up for the click, which may be a memoized lookup. */
    memberLastSeenAt: z.date().nullable(),
    linkId: z.string(),
    timestamp: z.date(),
  }),
});

export type MemberLinkClickEventPayload = EventPayload<typeof MemberLinkClickEvent>;
