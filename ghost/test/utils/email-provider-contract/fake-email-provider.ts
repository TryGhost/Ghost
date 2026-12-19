import crypto from 'node:crypto';
import errors from '@tryghost/errors';
import { escapeExpression } from 'handlebars';
import {
  EmailProviderError,
  type EmailProviderFailure,
} from '../../../core/server/lib/email-providers/errors';
import type {
  FetchEventsOptions,
  FetchEventsResult,
} from '../../../core/server/lib/email-providers/events';
import type {
  EmailProvider,
  EmailProviderCapabilities,
  EmailProviderName,
} from '../../../core/server/lib/email-providers/provider';
import {
  LIST_UNSUBSCRIBE_REPLACEMENT_ID,
  type BatchEmail,
  type BatchSendOptions,
  type BatchSendResult,
  type MessageBatch,
  type MessageResult,
  type ReplacementDefinition,
  type SingleEmail,
  type SingleSendResult,
} from '../../../core/server/lib/email-providers/sending';
import type {
  SuppressionReason,
  SuppressionRemoval,
} from '../../../core/server/lib/email-providers/suppressions';
import type { Delivery, ProviderHarness, PublishedEvent } from './index';

/**
 * A deliberate break in the contract, so the contract suite's own tests can check that it notices.
 * Real tests leave it null.
 */
export type FakeEmailProviderDefect =
  | null
  | 'escapes-html-twice'
  | 'leaves-html-unescaped'
  | 'drops-list-unsubscribe'
  | 'throws-after-partial-send'
  | 'skips-events-after-safe-cursor';

export type FakeEmailProviderOptions = {
  readonly name: EmailProviderName;
  readonly configured: boolean;
  /** How `sendMessages` sends: one request for the batch, or one per recipient */
  readonly requests: 'one-per-batch' | 'one-per-recipient';
  readonly scheduledDelivery: boolean;
  readonly removableSuppressions: ReadonlySet<SuppressionReason>;
  readonly maximumRecipients: number;
  readonly maximumMessages: number;
  /** Events per batch handed to `fetchEvents`' handler */
  readonly eventPageSize: number;
  readonly defect: FakeEmailProviderDefect;
};

export const DEFAULT_FAKE_EMAIL_PROVIDER_OPTIONS: FakeEmailProviderOptions = {
  name: 'mailgun',
  configured: true,
  requests: 'one-per-batch',
  scheduledDelivery: true,
  removableSuppressions: new Set(['bounce', 'complaint', 'unsubscribe']),
  maximumRecipients: 50,
  maximumMessages: 20,
  eventPageSize: 2,
  defect: null,
};

type Format = 'html' | 'text';

const NOT_CONFIGURED = 'The fake email provider is not configured';

/**
 * An in-memory `EmailProvider` that passes the provider contract suite. It records what each
 * recipient would receive instead of sending anything, so tests can inject it wherever Ghost
 * takes a provider. It can send a batch as one request, as Mailgun does, or as one request per
 * recipient, as Helo does for automation emails.
 */
export class FakeEmailProvider implements EmailProvider {
  readonly name: EmailProviderName;
  readonly capabilities: EmailProviderCapabilities;
  readonly events = { fetchEvents: (options: FetchEventsOptions) => this.#fetchEvents(options) };
  readonly suppressions = {
    remove: (email: string, reason: SuppressionReason) => this.#removeSuppression(reason),
  };

  readonly #options: FakeEmailProviderOptions;
  #deliveries: Delivery[] = [];
  #publishedEvents: PublishedEvent[] = [];
  #sendFailure: { failure: EmailProviderFailure; after: number } | null = null;
  #failNextSuppressionRequest = false;
  #batchCount = 0;

  constructor(options: Partial<FakeEmailProviderOptions> = {}) {
    this.#options = { ...DEFAULT_FAKE_EMAIL_PROVIDER_OPTIONS, ...options };
    this.name = this.#options.name;
    this.capabilities = {
      scheduledDelivery: this.#options.scheduledDelivery,
      fallbackDomain: false,
      removableSuppressions: this.#options.removableSuppressions,
      eventConsistencyWindowMs: 30 * 60 * 1000,
    };
  }

  /** A harness for the provider contract suite, backed by this provider's records */
  harness(): ProviderHarness {
    return {
      provider: this,
      deliveries: () => this.#deliveries,
      failSendRequest: (failure, { after }) => {
        this.#sendFailure = { failure, after };
      },
      failNextSuppressionRequest: () => {
        this.#failNextSuppressionRequest = true;
      },
      publishEvents: (events) => {
        this.#publishedEvents.push(...events);
      },
      close: async () => {},
    };
  }

  isConfigured(): boolean {
    return this.#options.configured;
  }

  getMaximumRecipients(): number {
    return this.#options.maximumRecipients;
  }

  getMaximumMessages(): number {
    return this.#options.maximumMessages;
  }

  getTargetDeliveryWindow(): number {
    return this.#options.scheduledDelivery ? 5 * 60 * 1000 : 0;
  }

  async sendBatch(email: BatchEmail, options: BatchSendOptions): Promise<BatchSendResult> {
    this.#assertConfigured();
    if (email.recipients.length > this.#options.maximumRecipients) {
      throw new errors.IncorrectUsageError({
        message: `The fake email provider takes at most ${this.#options.maximumRecipients} recipients`,
      });
    }
    if (options.deliveryTime && !this.#options.scheduledDelivery) {
      throw new errors.IncorrectUsageError({ message: 'This provider cannot schedule delivery' });
    }
    if (
      options.expectedRecipientCount !== undefined &&
      options.expectedRecipientCount !== email.recipients.length
    ) {
      throw new errors.IncorrectUsageError({
        message: 'Recipient count does not match the expected count',
        code: 'BULK_EMAIL_RECIPIENT_VERIFICATION_FAILED',
      });
    }
    this.#takeSendFailure();

    for (const recipient of email.recipients) {
      const values = new Map(recipient.replacements.map(({ id, value }) => [id, value]));
      this.#deliver({
        stream: 'newsletters',
        to: recipient.email,
        from: email.from,
        replyTo: email.replyTo,
        subject: email.subject,
        html: this.#personalize(email.html, email.replacementDefinitions, values, 'html'),
        text: this.#personalize(email.plaintext, email.replacementDefinitions, values, 'text'),
        listUnsubscribe: this.#listUnsubscribe(values),
        trackOpens: options.openTrackingEnabled,
        deliveryTime: options.deliveryTime ?? null,
        emailId: email.emailId,
        messageId: `${crypto.randomUUID()}@fake.example.com`,
      });
    }

    this.#batchCount += 1;
    return {
      messageId: null,
      providerBatchId:
        this.#options.requests === 'one-per-recipient' ? `batch-${this.#batchCount}` : null,
    };
  }

  async sendMessages(batch: MessageBatch): Promise<ReadonlyMap<string, MessageResult>> {
    this.#assertConfigured();
    if (batch.recipients.length > this.#options.maximumMessages) {
      throw new errors.IncorrectUsageError({
        message: `The fake email provider takes at most ${this.#options.maximumMessages} messages`,
      });
    }
    const keys = new Set<string>();
    const addresses = new Set<string>();
    for (const { key, email } of batch.recipients) {
      if (keys.has(key) || addresses.has(email.toLowerCase())) {
        throw new errors.IncorrectUsageError({
          message: 'A message batch cannot hold a key or an address twice',
        });
      }
      keys.add(key);
      addresses.add(email.toLowerCase());
    }

    const deliver = (recipient: MessageBatch['recipients'][number]): string => {
      const values = new Map(recipient.replacements.map(({ id, value }) => [id, value]));
      const messageId = `${recipient.key}.${crypto.createHash('sha256').update(recipient.email).digest('hex').slice(0, 16)}@fake.example.com`;
      this.#deliver({
        stream: batch.stream,
        to: recipient.email,
        from: batch.from,
        replyTo: batch.replyTo,
        subject: this.#personalize(batch.subject, batch.replacementDefinitions, values, 'text'),
        html: this.#personalize(batch.html, batch.replacementDefinitions, values, 'html'),
        text: this.#personalize(batch.plaintext, batch.replacementDefinitions, values, 'text'),
        listUnsubscribe: this.#listUnsubscribe(values),
        trackOpens: batch.trackOpens,
        deliveryTime: null,
        emailId: null,
        messageId,
      });
      return messageId;
    };

    if (this.#options.requests === 'one-per-batch') {
      this.#takeSendFailure();
      return new Map(
        batch.recipients.map((recipient) => [
          recipient.key,
          { status: 'accepted', messageId: deliver(recipient) },
        ]),
      );
    }

    const results = new Map<string, MessageResult>();
    for (const recipient of batch.recipients) {
      try {
        this.#takeSendFailure();
        results.set(recipient.key, { status: 'accepted', messageId: deliver(recipient) });
      } catch (err) {
        if (!(err instanceof EmailProviderError)) {
          throw err;
        }
        if (this.#options.defect === 'throws-after-partial-send') {
          throw err;
        }
        results.set(recipient.key, { status: 'failed', error: err });
      }
    }
    return results;
  }

  async sendSingle(email: SingleEmail): Promise<SingleSendResult> {
    this.#assertConfigured();
    this.#takeSendFailure();
    const messageId = `${crypto.randomUUID()}@fake.example.com`;
    this.#deliver({
      stream: email.stream,
      to: email.to,
      from: email.from,
      replyTo: email.replyTo,
      subject: email.subject,
      html: email.html,
      text: email.plaintext,
      listUnsubscribe: null,
      trackOpens: false,
      deliveryTime: null,
      emailId: null,
      messageId,
    });
    return { messageId };
  }

  async #fetchEvents({
    stream,
    begin,
    end,
    types,
    maxEvents,
    signal,
    batchHandler,
  }: FetchEventsOptions): Promise<FetchEventsResult> {
    if (!this.#options.configured) {
      return { safeCursor: null, interrupted: false };
    }
    const wantedTypes = new Set(types);
    const matching = this.#publishedEvents
      .filter(
        (event) =>
          event.stream === stream &&
          wantedTypes.has(event.type) &&
          event.timestamp >= begin &&
          event.timestamp <= end,
      )
      .toSorted((a, b) => a.timestamp.getTime() - b.timestamp.getTime());

    let handedCount = 0;
    let lastTimestamp: Date | null = null;
    for (let start = 0; start < matching.length; start += this.#options.eventPageSize) {
      if (signal?.aborted) {
        return { safeCursor: lastTimestamp ?? begin, interrupted: true };
      }
      // The limit is soft: stopping only once past begin means a fetch resumed at its cursor
      // always moves on, however many events share one timestamp
      if (handedCount >= maxEvents && lastTimestamp !== null && lastTimestamp > begin) {
        const safeCursor =
          this.#options.defect === 'skips-events-after-safe-cursor' ? end : lastTimestamp;
        return { safeCursor, interrupted: false };
      }
      const page = matching.slice(start, start + this.#options.eventPageSize);
      await batchHandler(page.map(({ stream: _stream, ...event }) => event));
      handedCount += page.length;
      lastTimestamp = page.at(-1)?.timestamp ?? lastTimestamp;
    }
    return { safeCursor: null, interrupted: false };
  }

  async #removeSuppression(reason: SuppressionReason): Promise<SuppressionRemoval> {
    if (!this.#options.removableSuppressions.has(reason)) {
      return 'not-permitted';
    }
    if (!this.#options.configured) {
      return 'failed';
    }
    if (this.#failNextSuppressionRequest) {
      this.#failNextSuppressionRequest = false;
      return 'failed';
    }
    return 'removed';
  }

  #assertConfigured() {
    if (!this.#options.configured) {
      throw new EmailProviderError({
        provider: this.name,
        failure: 'permanent',
        message: NOT_CONFIGURED,
        statusCode: null,
        providerCode: null,
      });
    }
  }

  /** Counts one send request, and throws the queued failure if this request is the one to fail */
  #takeSendFailure() {
    if (this.#sendFailure === null) {
      return;
    }
    if (this.#sendFailure.after > 0) {
      this.#sendFailure = { ...this.#sendFailure, after: this.#sendFailure.after - 1 };
      return;
    }
    const { failure } = this.#sendFailure;
    this.#sendFailure = null;
    throw new EmailProviderError({
      provider: this.name,
      failure,
      message: `Fake ${failure} failure`,
      statusCode: failure === 'permanent' ? 400 : null,
      providerCode: null,
    });
  }

  #deliver(delivery: Delivery) {
    this.#deliveries = [...this.#deliveries, delivery];
  }

  #listUnsubscribe(values: ReadonlyMap<string, string>): string | null {
    if (this.#options.defect === 'drops-list-unsubscribe') {
      return null;
    }
    return values.get(LIST_UNSUBSCRIBE_REPLACEMENT_ID) ?? null;
  }

  /**
   * Replaces every token in one pass, so a value is never itself searched for tokens, and with a
   * function, so `$&` in a value isn't a replacement pattern.
   */
  #personalize(
    content: string,
    definitions: ReadonlyArray<ReplacementDefinition>,
    values: ReadonlyMap<string, string>,
    format: Format,
  ): string {
    if (definitions.length === 0) {
      return content;
    }
    const byToken = definitions.map((definition) => ({
      definition,
      pattern: new RegExp(definition.token.source, definition.token.flags.replace('g', '')),
    }));
    const combined = new RegExp(
      byToken.map(({ pattern }) => `(?:${pattern.source})`).join('|'),
      'g',
    );
    return content.replace(combined, (match) => {
      const found = byToken.find(({ pattern }) => pattern.test(match));
      if (!found) {
        return match;
      }
      const value = values.get(found.definition.id);
      if (value === undefined) {
        throw new errors.IncorrectUsageError({
          message: `No value for replacement ${found.definition.id}`,
        });
      }
      return format === 'html' && !found.definition.trusted ? this.#escapeHtml(value) : value;
    });
  }

  #escapeHtml(value: string): string {
    switch (this.#options.defect) {
      case 'leaves-html-unescaped':
        return value;
      case 'escapes-html-twice':
        return escapeExpression(escapeExpression(value));
      default:
        return escapeExpression(value);
    }
  }
}
