import type { EmailProviderError } from './errors';
import type { EmailProviderCapabilities, EmailProviderName } from './provider';

/**
 * Where one value goes in the content. Content reaches a provider with Ghost's `%%{id}%%` tokens
 * still in it, alongside these definitions and each recipient's values, and the provider turns
 * them into its own per-recipient substitution, so it alone does the escaping.
 *
 * `trusted` values are server-generated, such as URLs, uuids and keys, and go into HTML as they
 * are. Every other value is HTML-escaped exactly once in the HTML part, and inserted unchanged in
 * the text part and the subject.
 */
export type ReplacementDefinition = {
  readonly id: string;
  readonly token: RegExp;
  readonly trusted?: boolean;
};

/**
 * The replacement holding a recipient's one-click unsubscribe URL. A provider sends it as the
 * recipient's `List-Unsubscribe` header, as well as wherever its token appears.
 */
export const LIST_UNSUBSCRIBE_REPLACEMENT_ID = 'list_unsubscribe';

type Content = {
  readonly from: string;
  readonly replyTo: string | null;
  readonly subject: string;
  readonly html: string;
  readonly plaintext: string;
  readonly replacementDefinitions: ReadonlyArray<ReplacementDefinition>;
};

export type BatchRecipient = {
  readonly email: string;
  readonly replacements: ReadonlyArray<{
    readonly id: string;
    readonly token: RegExp;
    readonly value: string;
  }>;
};

/**
 * One batch of a newsletter, as `SendingService` builds it. Tokens are replaced in the HTML and
 * text parts. Newsletter subjects carry no tokens.
 */
export type BatchEmail = Content & {
  /** Null for a test email, which has no email record */
  readonly emailId: string | null;
  /** Sending domain to use instead of the configured one; needs `capabilities.fallbackDomain` */
  readonly domainOverride?: string;
  readonly recipients: ReadonlyArray<BatchRecipient>;
};

export type BatchSendOptions = {
  readonly openTrackingEnabled: boolean;
  readonly clickTrackingEnabled: boolean;
  /** Needs `capabilities.scheduledDelivery`; a provider without it rejects the batch */
  readonly deliveryTime?: Date;
  /**
   * Recipient accounting: the number of recipients the batch must hold. A provider that builds a
   * different number of messages throws the recipient verification error instead of sending.
   */
  readonly expectedRecipientCount?: number;
  /** The email batch's id. Stable across retries, so a provider may use it as an idempotency key */
  readonly batchId?: string;
};

/**
 * Builds the email service's recipient accounting error, which also logs the mismatch it reports.
 * Composition hands it to each provider, which throws it when its payload count is off.
 */
export type RecipientVerificationErrorFactory = (
  emailId: string | null,
  reason: 'provider_payload_count',
  details: { batch_id?: string; expected: number; actual: number },
  options: { countMismatch: boolean },
) => Error;

export type BatchSendResult = {
  /** The provider's id for the request, when one id covers the batch; otherwise null */
  readonly messageId: string | null;
  /** The provider's own handle for the batch, when it has one */
  readonly providerBatchId: string | null;
};

/** One automation email to several members, rendered once and personalized per recipient */
export type MessageBatch = Content & {
  readonly stream: 'automations';
  readonly trackOpens: boolean;
  readonly recipients: ReadonlyArray<MessageRecipient>;
};

export type MessageRecipient = {
  /**
   * The caller's id for this message, unique in the batch and the same on every retry, such as the
   * automation run step id. Results are keyed by it. A provider gives a key the same message id
   * every time it is sent to the same address, so events from an earlier attempt still find the
   * recipient, and may use it for idempotency.
   */
  readonly key: string;
  /** Unique in the batch, ignoring case */
  readonly email: string;
  readonly replacements: ReadonlyArray<{ readonly id: string; readonly value: string }>;
};

export type MessageResult =
  | {
      readonly status: 'accepted';
      /** Without angle brackets. Events for this message carry it as their `providerId` */
      readonly messageId: string;
    }
  | {
      readonly status: 'failed';
      readonly error: EmailProviderError;
    };

/** One fully rendered email to one address. Providers never track opens or clicks on these */
export type SingleEmail = {
  readonly stream: 'gifts';
  readonly to: string;
  readonly from: string;
  readonly replyTo: string | null;
  readonly subject: string;
  readonly html: string;
  readonly plaintext: string;
};

export type SingleSendResult = {
  /** Without angle brackets. Events for this message carry it as their `providerId` */
  readonly messageId: string;
};

export type EmailSender = {
  readonly name: EmailProviderName;
  readonly capabilities: EmailProviderCapabilities;
  /** Whether the provider has the credentials it needs. The send methods require it */
  isConfigured(): boolean;
  /** The most recipients `sendBatch` takes */
  getMaximumRecipients(): number;
  /** The most recipients `sendMessages` takes */
  getMaximumMessages(): number;
  /** The window, in milliseconds, a scheduled newsletter is spread over; 0 sends at once */
  getTargetDeliveryWindow(): number;
  /**
   * Sends one newsletter batch in full or not at all. Throws `EmailProviderError` when the
   * provider didn't accept it, and the recipient verification error when the recipient count
   * doesn't match `expectedRecipientCount`.
   */
  sendBatch(email: BatchEmail, options: BatchSendOptions): Promise<BatchSendResult>;
  /**
   * Sends one automation email to each recipient, and resolves to exactly one result per
   * recipient key. A provider that sends the batch in one request throws `EmailProviderError` when
   * that request fails, because every recipient shares its outcome. A provider that sends a
   * request per recipient reports each failure as that recipient's result, so a retry can leave
   * out the recipients it already reached.
   */
  sendMessages(batch: MessageBatch): Promise<ReadonlyMap<string, MessageResult>>;
  sendSingle(email: SingleEmail): Promise<SingleSendResult>;
};
