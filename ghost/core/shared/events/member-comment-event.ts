import { z } from 'zod';
import { defineEvent, type EventPayload } from '#support/events';

export const MemberCommentEvent = defineEvent({
  name: 'member.commented',
  schema: z.object({
    memberId: z.string(),
    postId: z.string(),
    commentId: z.string(),
    timestamp: z.date(),
  }),
});

export type MemberCommentEventPayload = EventPayload<typeof MemberCommentEvent>;
