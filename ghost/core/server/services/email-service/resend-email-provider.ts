import crypto from 'node:crypto';
import errors, { utils as errorUtils } from '@tryghost/errors';
import createDebug from '@tryghost/debug';
import { z } from 'zod';
import {
  createRecipientVariables,
  getHtmlEscapedIds,
} from '../../lib/mailgun/mailgun-recipient-variables';
import { buildRecipientMessageId } from '../../lib/mailgun/mailgun-recipient-message-id';
import { RESEND_EMAIL_ID_TAG, RESEND_CONFIG_TAG } from '../../lib/resend/resend-email-tags';
import {
  ResendBatchResponse,
  ResendConfig,
  ResendErrorResponse,
} from '../../lib/resend/resend-schemas';
import {
  RECIPIENT_VERIFICATION_CODE,
  recipientVerificationError,
  countsDiffer,
} from './recipient-accounting';

const debug = createDebug('email-service:resend-provider-service');

const DEFAULT_BASE_URL = 'https://api.resend.com';
const REQUEST_TIMEOUT_MS = 60 * 1000;

/**
 * Resend accepts at most 100 emails in one batch request.
 * REF: https://resend.com/docs/api-reference/emails/send-batch-emails
 */
export const MAX_BATCH_SIZE = 100;

type Config = {
  get: (key: string) => unknown;
};

/** `uniqueid`, renamed to `uniqueid_<n>` by the renderer when the token has a fallback */
const UNIQUE_ID_REPLACEMENT = /^uniqueid(_\d+)?$/;

const BulkEmailConfig = z.object({
  batchSize: z.number().int().positive().optional().catch(undefined),
  targetDeliveryWindow: z.coerce.number().int().positive().optional().catch(undefined),
});
type BulkEmailConfig = z.infer<typeof BulkEmailConfig>;

type ReplacementDefinition = {
  id: string;
  token: RegExp;
  trusted?: boolean;
};

type Recipient = {
  email: string;
  replacements: { id: string; token: RegExp; value: unknown }[];
};

/** The parts of `EmailData` (see sending-service.js) a bulk email provider reads */
export type EmailData = {
  html?: string;
  plaintext?: string;
  subject: string;
  from: string;
  replyTo?: string;
  emailId: string | null;
  recipients: Recipient[];
  replacementDefinitions: ReplacementDefinition[];
};

/** `EmailSendingOptions` in sending-service.js; tracking is a Resend domain setting */
export type EmailSendingOptions = {
  clickTrackingEnabled?: boolean;
  openTrackingEnabled?: boolean;
  useFallbackAddress?: boolean;
  deliveryTime?: Date;
  batchId?: string;
  expectedRecipientCount?: number;
};

/** `IEmailProviderService` in sending-service.js */
export interface BulkEmailProvider {
  send(data: EmailData, options: EmailSendingOptions): Promise<{ id: string | null }>;
  getMaximumRecipients(): number;
  getTargetDeliveryWindow(): number;
}

type ResendMessage = {
  from: string;
  to: string[];
  subject: string;
  headers: Record<string, string>;
  html?: string;
  text?: string;
  reply_to?: string;
  tags?: { name: string; value: string }[];
  scheduled_at?: string;
};

/**
 * Sends newsletters through Resend's batch API.
 *
 * Mailgun renders per-recipient values itself from recipient variables. Resend has no such
 * feature, so each recipient gets its own message in the batch with the replacements already
 * applied: the same values Mailgun would substitute, HTML-escaped in the html body for
 * values a member controls.
 *
 * One Ghost batch is one Resend request (the maximum recipients is capped at 100), sent with
 * an idempotency key derived from the batch, so Ghost's retries of a batch never deliver
 * twice. Resend refuses a key that comes back with a different payload, so the one value
 * Ghost generates anew on every build, `uniqueid`, is derived from that key instead. A key
 * that Resend already holds with another body (a later sending run) means the batch was
 * accepted, so it counts as sent.
 */
export class ResendEmailProvider implements BulkEmailProvider {
  #config: Config;
  #fetch: typeof fetch;

  constructor({ config, fetch: fetchImpl }: { config: Config; fetch?: typeof fetch }) {
    this.#config = config;
    this.#fetch = fetchImpl ?? globalThis.fetch;
  }

  /** `bulkEmail.resend` from config; an invalid value counts as not configured */
  #getResendConfig(): ResendConfig {
    const parsed = ResendConfig.safeParse(this.#config.get('bulkEmail:resend') ?? {});
    return parsed.success ? parsed.data : {};
  }

  /** The shared `bulkEmail` settings in config; values that are not usable are ignored */
  #getBulkEmailConfig(): BulkEmailConfig {
    const parsed = BulkEmailConfig.safeParse(this.#config.get('bulkEmail') ?? {});
    return parsed.success ? parsed.data : {};
  }

  /** Whether an API key is configured */
  isConfigured(): boolean {
    return !!this.#getResendConfig().apiKey;
  }

  async send(data: EmailData, options: EmailSendingOptions): Promise<{ id: string | null }> {
    const { recipients, emailId } = data;

    const startTime = Date.now();
    debug(`sending message to ${recipients.length} recipients`);

    try {
      const resendConfig = ResendConfig.safeParse(this.#config.get('bulkEmail:resend') ?? {});
      if (!resendConfig.success) {
        throw new errors.EmailError({
          message: 'Resend is not configured',
          context: `bulkEmail.resend is invalid: ${z.prettifyError(resendConfig.error)}`,
          code: 'BULK_EMAIL_SEND_FAILED',
        });
      }
      const { apiKey, baseUrl = DEFAULT_BASE_URL } = resendConfig.data;
      if (!apiKey) {
        throw new errors.EmailError({
          message: 'Resend is not configured',
          context: 'bulkEmail.resend.apiKey is missing',
          code: 'BULK_EMAIL_SEND_FAILED',
        });
      }

      if (recipients.length > MAX_BATCH_SIZE) {
        throw new errors.IncorrectUsageError({
          message: `Resend only supports sending to ${MAX_BATCH_SIZE} recipients at a time`,
        });
      }

      const uniqueRecipients = new Set(recipients.map((recipient) => recipient.email)).size;
      if (
        options.expectedRecipientCount !== undefined &&
        uniqueRecipients !== options.expectedRecipientCount
      ) {
        throw recipientVerificationError(
          emailId,
          'provider_payload_count',
          {
            batch_id: options.batchId,
            expected: options.expectedRecipientCount,
            actual: uniqueRecipients,
          },
          {
            countMismatch: countsDiffer(options.expectedRecipientCount, uniqueRecipients),
          },
        );
      }

      const messages = this.buildMessages(data, options);

      const headers: Record<string, string> = {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      };
      const idempotencyKey = this.#getIdempotencyKey(data, options);
      if (idempotencyKey) {
        headers['Idempotency-Key'] = idempotencyKey;
      }

      const url = `${baseUrl.replace(/\/+$/, '')}/emails/batch`;
      let { response, body } = await this.#postBatch(url, headers, messages);

      // The body never depends on the clock, so a retry repeats it byte for byte: Resend
      // replays the first answer for the key, even after the delivery time has passed.
      // When Resend refuses the scheduled body because that time has passed (422, which
      // does not use up the key), the same messages are sent at once without
      // `scheduled_at`, under the same key.
      if (
        !response.ok &&
        messages.some((message) => message.scheduled_at) &&
        isPastScheduleRefusal(response.status, body)
      ) {
        ({ response, body } = await this.#postBatch(url, headers, withoutSchedule(messages)));
      }

      // Resend keeps a key only for a request it accepted (a refused one leaves it unused),
      // so this answer means the batch was accepted earlier, under a body that differs
      // from this one: a later sending run with another delivery time, or member values
      // that changed in between. Sending again would need a new key and deliver twice.
      if (idempotencyKey && isUsedKeyRefusal(response.status, body)) {
        debug(
          `Resend already accepted batch ${options.batchId ?? idempotencyKey} of email ${emailId} under the same idempotency key with another body; not sending it again`,
        );
        return { id: null };
      }

      if (!response.ok) {
        throw this.#createResendError(response.status, body);
      }

      const accepted = ResendBatchResponse.safeParse(body);
      const sentCount = accepted.success ? accepted.data.data.length : 0;
      if (sentCount !== messages.length) {
        throw new errors.EmailError({
          statusCode: response.status,
          message: `Resend accepted ${sentCount} of ${messages.length} messages`,
          errorDetails: JSON.stringify(
            accepted.success ? (accepted.data.errors ?? null) : null,
          ).slice(0, 2000),
          context: 'Resend Error: partial batch',
          code: 'BULK_EMAIL_SEND_FAILED',
        });
      }

      debug(`sent message (${Date.now() - startTime}ms)`);

      // Every recipient has its own Resend id, so the batch has no single provider id.
      // Webhook events are joined on the email id tag instead.
      return { id: null };
    } catch (e) {
      debug(`failed to send message (${Date.now() - startTime}ms)`);

      if (
        (e as { code?: unknown })?.code === RECIPIENT_VERIFICATION_CODE ||
        errorUtils.isGhostError(e as Error)
      ) {
        throw e;
      }

      throw new errors.EmailError({
        statusCode: undefined,
        message: `Resend Error: ${e instanceof Error ? e.message : String(e)}`.slice(0, 2000),
        errorDetails: undefined,
        context: 'Resend Error',
        code: 'BULK_EMAIL_SEND_FAILED',
      });
    }
  }

  /**
   * Builds one Resend message per recipient, with all replacements applied
   */
  buildMessages(
    data: EmailData,
    options: Pick<EmailSendingOptions, 'deliveryTime' | 'batchId'> = {},
  ): ResendMessage[] {
    const { subject, html, plaintext, from, replyTo, emailId, recipients, replacementDefinitions } =
      data;

    const htmlEscapedIds = getHtmlEscapedIds(replacementDefinitions);
    const domain = this.#getDomain(from);

    const tags: { name: string; value: string }[] = [];
    if (emailId) {
      tags.push({ name: RESEND_EMAIL_ID_TAG, value: emailId });
    }
    const { apiKey = '', tag: tagFromConfig } = this.#getResendConfig();
    const idempotencyKey = this.#getIdempotencyKey(data, options);
    if (tagFromConfig) {
      tags.push({ name: RESEND_CONFIG_TAG, value: tagFromConfig });
    }

    // Not compared with the clock: a retry must send the same body under the same key.
    // `BatchSendingService` passes only delivery times that were ahead when the run started.
    const scheduledAt =
      options.deliveryTime instanceof Date ? options.deliveryTime.toISOString() : undefined;

    return recipients.map((recipient) => {
      const replacements = idempotencyKey
        ? recipient.replacements.map((replacement) =>
            UNIQUE_ID_REPLACEMENT.test(replacement.id)
              ? {
                  ...replacement,
                  value: deriveUniqueId(apiKey, `${idempotencyKey}\n${recipient.email}`),
                }
              : replacement,
          )
        : recipient.replacements;
      const variables = createRecipientVariables(replacements, htmlEscapedIds);

      const headers: Record<string, string> = {
        'Auto-Submitted': 'auto-generated',
        'X-Auto-Response-Suppress': 'OOF, AutoReply',
      };
      if (emailId) {
        headers['X-Ghost-Email-Id'] = emailId;
      }
      if (typeof variables.list_unsubscribe === 'string' && variables.list_unsubscribe) {
        headers['List-Unsubscribe'] = `<${variables.list_unsubscribe}>`;
        headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
      }
      if (domain) {
        // Same per-recipient Message-Id as the Mailgun path, so replies don't thread together
        headers['Message-ID'] = `<${buildRecipientMessageId({
          emailId,
          recipientEmail: recipient.email,
          domain,
        })}>`;
      }

      const message: ResendMessage = {
        from,
        to: [recipient.email],
        subject,
        headers,
      };
      if (html) {
        message.html = replaceTokens(html, replacementDefinitions, variables, true);
      }
      if (plaintext) {
        message.text = replaceTokens(plaintext, replacementDefinitions, variables, false);
      }
      if (replyTo) {
        message.reply_to = replyTo;
      }
      if (tags.length) {
        message.tags = tags;
      }
      if (scheduledAt) {
        message.scheduled_at = scheduledAt;
      }
      return message;
    });
  }

  /**
   * Stable per batch so that a retry of the same batch is deduplicated by Resend.
   * Test emails have no email id and are not deduplicated.
   */
  #getIdempotencyKey(
    data: EmailData,
    options: Pick<EmailSendingOptions, 'batchId'>,
  ): string | undefined {
    if (!data.emailId) {
      return undefined;
    }
    if (options.batchId) {
      return `ghost-email/${data.emailId}/batch/${options.batchId}`;
    }
    const digest = crypto.createHash('sha256');
    for (const email of data.recipients.map((recipient) => recipient.email).sort()) {
      digest.update(email).update('\n');
    }
    return `ghost-email/${data.emailId}/recipients/${digest.digest('hex')}`;
  }

  /** @param from e.g. `"Site" <newsletter@example.com>` */
  #getDomain(from: string): string | null {
    const match = /@([^\s>]+)>?\s*$/.exec(from || '');
    return match ? match[1].toLowerCase() : null;
  }

  async #postBatch(url: string, headers: Record<string, string>, messages: ResendMessage[]) {
    const response = await this.#fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      // Some gateway errors have no JSON body; the status code is enough
    }
    return { response, body };
  }

  /** @param body Resend's error body, `{statusCode, name, message}`, when there is one */
  #createResendError(status: number, body: unknown) {
    const parsed = ResendErrorResponse.safeParse(body);
    const name = (parsed.success && parsed.data.name) || 'unknown_error';
    const message = (parsed.success && parsed.data.message) || `HTTP ${status}`;
    return new errors.EmailError({
      statusCode: status,
      message: `Resend Error ${status}: ${message}`.slice(0, 2000),
      errorDetails: JSON.stringify({ status, name, message }).slice(0, 2000),
      context: `Resend Error ${status}: ${name}`,
      help: 'https://docs.ghost.org/newsletters/#bulk-email-configuration',
      code: 'BULK_EMAIL_SEND_FAILED',
    });
  }

  getMaximumRecipients(): number {
    const { batchSize } = this.#getBulkEmailConfig();
    return batchSize !== undefined && batchSize < MAX_BATCH_SIZE ? batchSize : MAX_BATCH_SIZE;
  }

  /** Returns the configured delay between batches in milliseconds */
  getTargetDeliveryWindow(): number {
    return this.#getBulkEmailConfig().targetDeliveryWindow ?? 0;
  }
}

/** Resend refuses a scheduled batch whose `scheduled_at` has passed (422 validation_error) */
function isPastScheduleRefusal(status: number, body: unknown): boolean {
  const parsed = ResendErrorResponse.safeParse(body);
  return (
    status === 422 &&
    parsed.success &&
    parsed.data.name === 'validation_error' &&
    /scheduled_at/.test(parsed.data.message ?? '')
  );
}

/**
 * The idempotency key was used within 24 hours by a request with another body (409). A
 * request still in progress under the key is a different 409 (`concurrent_idempotent_requests`).
 */
function isUsedKeyRefusal(status: number, body: unknown): boolean {
  const parsed = ResendErrorResponse.safeParse(body);
  return status === 409 && parsed.success && parsed.data.name === 'invalid_idempotent_request';
}

function withoutSchedule(messages: ResendMessage[]): ResendMessage[] {
  return messages.map(({ scheduled_at: _scheduledAt, ...message }) => message);
}

/**
 * A UUID-shaped id that is the same for the same seed. Keyed with a secret because it ends
 * up in third-party image URLs and the seed contains the recipient's address.
 */
function deriveUniqueId(secret: string, seed: string): string {
  const hex = crypto.createHmac('sha256', secret).update(seed).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Replaces each token with the recipient's value. Like the Mailgun path, values a member
 * controls go into the html body HTML-escaped (the `<id>_html` variable).
 */
function replaceTokens(
  content: string,
  replacementDefinitions: ReplacementDefinition[],
  variables: Record<string, unknown>,
  isHtml: boolean,
): string {
  for (const def of replacementDefinitions) {
    const key = isHtml && !def.trusted ? `${def.id}_html` : def.id;
    const value = variables[key];
    const replacement = value === undefined || value === null ? '' : String(value);
    // A function replacer, so `$&` and friends in a value are inserted literally
    content = content.replace(def.token, () => replacement);
  }
  return content;
}
