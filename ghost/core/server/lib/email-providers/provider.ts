import type { EmailEventSource } from './events';
import type { EmailSender } from './sending';
import type { SuppressionGateway, SuppressionReason } from './suppressions';

export type EmailProviderName = 'mailgun';

/**
 * Which flow an email belongs to. Sends name their stream, and event queries ask for one, so a
 * provider can tag what it sends the same way it filters what it reads back.
 */
export type EmailStream = 'newsletters' | 'automations' | 'gifts';

export type EmailProviderCapabilities = {
  /** Accepts a delivery time on newsletter batches. Without it, Ghost doesn't spread a send */
  readonly scheduledDelivery: boolean;
  /** Can send from Ghost(Pro)'s fallback domain while a custom domain warms up */
  readonly fallbackDomain: boolean;
  /** The suppression reasons the provider's API lets Ghost remove */
  readonly removableSuppressions: ReadonlySet<SuppressionReason>;
  /** How long after an event happens it can still first appear in the provider's event API */
  readonly eventConsistencyWindowMs: number;
};

/**
 * One email provider: a sender, a source of delivery events and a gateway to its suppression list.
 * The contract suite in `ghost/test/utils/email-provider-contract/` holds every provider to the
 * behaviour these ports describe.
 */
export type EmailProvider = EmailSender & {
  readonly events: EmailEventSource;
  readonly suppressions: SuppressionGateway;
};
