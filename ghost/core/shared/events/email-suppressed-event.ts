import { z } from 'zod';
import { defineEvent, type EventPayload } from '#support/events';

export const EmailSuppressedEvent = defineEvent({
  name: 'email.suppressed',
  schema: z.object({
    emailAddress: z.string(),
    emailId: z.string().nullable(),
    reason: z.enum(['bounce', 'spam']),
    timestamp: z.date(),
  }),
});

export type EmailSuppressedEventPayload = EventPayload<typeof EmailSuppressedEvent>;
