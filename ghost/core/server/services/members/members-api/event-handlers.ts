import type { EmailSuppressedEventPayload } from '../../../../shared/events/email-suppressed-event';

/** The typed events the members API handles. Boot registers each method as a subscriber. */
export interface MembersApiEventHandlers {
  handleEmailSuppressed(event: EmailSuppressedEventPayload): Promise<void>;
}
