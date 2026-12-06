// @ts-expect-error This module lacks type definitions.
import MailgunEmailSuppressionList from './mailgun-email-suppression-list';
import type { EmailBouncedEvent } from '../email-service/events/email-bounced-event';

/**
 * Resend keeps its own suppression list and has no API to change it, so removing an
 * address here only clears Ghost's own list. Resend's account suppression list is managed
 * in the Resend dashboard.
 */
const resendApiClient = {
  removeBounce: async () => {},
  removeComplaint: async () => {},
  removeUnsubscribe: async () => {},
};

/**
 * Ghost's suppression list for newsletters sent through Resend.
 *
 * Resend reports a permanent bounce only for a hard bounce and suppresses the address on its
 * side straight away (a later send emits `email.suppressed`), so one permanent failure is
 * enough to suppress the address in Ghost too. Mailgun is still polled for newsletters sent
 * before a switch to Resend, and its failures keep Mailgun's policy. Spam complaints are
 * handled as for Mailgun.
 */
export class ResendEmailSuppressionList extends MailgunEmailSuppressionList {
  constructor({ Suppression }: { Suppression: unknown }) {
    super({ Suppression, apiClient: resendApiClient });
  }

  isSuppressedByProvider(event: EmailBouncedEvent): boolean {
    return event.provider === 'resend' || super.isSuppressedByProvider(event);
  }
}
