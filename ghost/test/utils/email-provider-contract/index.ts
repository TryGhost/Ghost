import type { EmailProviderFailure } from '../../../core/server/lib/email-providers/errors';
import type { ProviderEmailEvent } from '../../../core/server/lib/email-providers/events';
import type { EmailProvider, EmailStream } from '../../../core/server/lib/email-providers/provider';
import { describeEventTests } from './events';
import { describeSendingTests } from './sending';
import { describeSuppressionTests } from './suppressions';

/** One message as its recipient would receive it */
export type Delivery = {
  readonly stream: EmailStream;
  readonly to: string;
  readonly from: string;
  readonly replyTo: string | null;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  /** The one-click unsubscribe URL Ghost gave for the message's `List-Unsubscribe` header */
  readonly listUnsubscribe: string | null;
  readonly trackOpens: boolean;
  readonly deliveryTime: Date | null;
  /** The newsletter email id the message carries for events */
  readonly emailId: string | null;
  /** The message id events for this message carry */
  readonly messageId: string;
};

export type PublishedEvent = ProviderEmailEvent & { readonly stream: EmailStream };

export type ProviderHarness = {
  readonly provider: EmailProvider;
  /** Every message the provider's accepted requests delivered, in request order */
  deliveries(): ReadonlyArray<Delivery>;
  /**
   * Lets `after` more requests that send email succeed, then fails the next one this way. Later
   * requests succeed. A provider that makes fewer requests never reaches the failure
   */
  failSendRequest(failure: EmailProviderFailure, options: { after: number }): void;
  /** Makes the next suppression request fail */
  failNextSuppressionRequest(): void;
  /** Makes these events available from the provider's event API */
  publishEvents(events: ReadonlyArray<PublishedEvent>): void;
  close(): Promise<void>;
};

export type ProviderHarnessFactory = (options: {
  configured: boolean;
}) => ProviderHarness | Promise<ProviderHarness>;

export type ContractTestFramework = {
  describe(name: string, fn: () => void): void;
  it(name: string, fn: () => Promise<void>): void;
};

/** What each part of the suite gets: the framework, and a way to run a test against a harness */
export type ContractTestContext = ContractTestFramework & {
  withHarness(
    fn: (harness: ProviderHarness) => Promise<void>,
    options?: { configured: boolean },
  ): () => Promise<void>;
};

/**
 * Runs the behaviour every email provider owes Ghost against one provider. The provider passes it
 * through a harness that stands in for the provider's API: the harness reports what each recipient
 * would receive after the provider's own substitution, fails requests on demand, and publishes
 * events for the provider to read back. Run it from a provider's tests:
 *
 *     runEmailProviderContractTests(createMailgunHarness, {describe, it});
 */
export function runEmailProviderContractTests(
  createHarness: ProviderHarnessFactory,
  framework: ContractTestFramework,
): void {
  const context: ContractTestContext = {
    ...framework,
    withHarness:
      (fn, { configured } = { configured: true }) =>
      async () => {
        const harness = await createHarness({ configured });
        try {
          await fn(harness);
        } finally {
          await harness.close();
        }
      },
  };

  framework.describe('email provider contract', function () {
    describeSendingTests(context);
    describeEventTests(context);
    describeSuppressionTests(context);
  });
}
