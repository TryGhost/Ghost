/**
 * @module
 * Translates Resend webhook events into the event shape Ghost's email analytics processors
 * read, the same shape `MailgunClient#normalizeEvent` produces for polled Mailgun events.
 *
 * | Resend                   | Ghost                                                          |
 * |--------------------------|----------------------------------------------------------------|
 * | `email.delivered`        | delivered                                                      |
 * | `email.opened`           | opened                                                         |
 * | `email.bounced`          | failed, permanent for a `Permanent` bounce, otherwise temporary |
 * | `email.suppressed`       | failed, permanent (Resend refused an address it suppressed)    |
 * | `email.delivery_delayed` | failed, temporary                                              |
 * | `email.failed`           | failed, temporary (a sending problem, not the address)         |
 * | `email.complained`       | complained                                                     |
 *
 * Other events (sent, clicked, scheduled...) map to null: Ghost tracks clicks itself. So do
 * events without Ghost's email id tag, which were not sent as a newsletter, and payloads that do
 * not match the documented shape.
 */
import { RESEND_EMAIL_ID_TAG } from './resend-email-tags';
import { ResendWebhookEvent } from './resend-schemas';

export type { ResendWebhookEvent };

type ResendTags = NonNullable<NonNullable<ResendWebhookEvent['data']>['tags']>;

export type EmailAnalyticsEventError = {
  code: number;
  message: string;
  enhancedCode: string | null;
};

export type EmailAnalyticsEvent = {
  id: string;
  type: 'delivered' | 'opened' | 'failed' | 'complained';
  severity?: 'permanent' | 'temporary';
  recipientEmail: string;
  emailId: string;
  providerId: undefined;
  /** Tells these apart from polled Mailgun events, which have their own suppression policy */
  provider: 'resend';
  timestamp: Date;
  error: EmailAnalyticsEventError | null;
};

const SMTP_STATUS = /\b([245]\d\d)\b(?:[\s-]+([245]\.\d{1,3}\.\d{1,3}))?/;
const ENHANCED_STATUS = /\b([245]\.\d{1,3}\.\d{1,3})\b/;

function getEmailId(tags: ResendTags | undefined): string | undefined {
  if (Array.isArray(tags)) {
    return tags.find((tag) => tag?.name === RESEND_EMAIL_ID_TAG)?.value;
  }
  return tags?.[RESEND_EMAIL_ID_TAG];
}

function parseDate(value: string | undefined): Date | null {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date : null;
}

/** Takes the SMTP status codes from the bounce text when the receiving server gave them */
function buildError(message: string, defaultCode: number): EmailAnalyticsEventError {
  const smtp = SMTP_STATUS.exec(message);
  const enhancedCode = smtp?.[2] ?? ENHANCED_STATUS.exec(message)?.[1] ?? null;
  return {
    code: smtp ? Number(smtp[1]) : defaultCode,
    message: message.substring(0, 2000),
    enhancedCode: enhancedCode ? enhancedCode.substring(0, 50) : null,
  };
}

/**
 * @param body The parsed webhook body, validated here
 * @param eventId Unique id of the delivery (the `svix-id` header)
 */
export function mapResendEvent(body: unknown, eventId: string): EmailAnalyticsEvent | null {
  const parsed = ResendWebhookEvent.safeParse(body);
  if (!parsed.success) {
    return null;
  }
  const payload = parsed.data;
  const data = payload.data;
  const emailId = getEmailId(data?.tags);
  const recipientEmail = Array.isArray(data?.to) ? data.to[0] : undefined;
  if (!data || !emailId || typeof recipientEmail !== 'string') {
    return null;
  }

  const timestamp =
    (payload.type === 'email.opened' && parseDate(data.open?.timestamp)) ||
    parseDate(payload.created_at) ||
    new Date();

  const base = {
    id: eventId,
    recipientEmail: recipientEmail.trim(),
    emailId,
    providerId: undefined,
    provider: 'resend' as const,
    timestamp,
    error: null,
  };

  switch (payload.type) {
    case 'email.delivered':
      return { ...base, type: 'delivered' };
    case 'email.opened':
      return { ...base, type: 'opened' };
    case 'email.complained':
      return { ...base, type: 'complained' };
    case 'email.bounced': {
      const bounce = data.bounce ?? {};
      const permanent = bounce.type === 'Permanent';
      const message = [
        bounce.subType ? `${bounce.type ?? 'Bounce'} (${bounce.subType})` : bounce.type,
        bounce.diagnosticCode?.[0],
        bounce.message,
      ]
        .filter(Boolean)
        .join(': ');
      return {
        ...base,
        type: 'failed',
        severity: permanent ? 'permanent' : 'temporary',
        error: buildError(message || 'Bounced', permanent ? 550 : 450),
      };
    }
    case 'email.suppressed': {
      const suppressed = data.suppressed ?? {};
      const message = ['Suppressed', suppressed.type, suppressed.message]
        .filter(Boolean)
        .join(': ');
      return {
        ...base,
        type: 'failed',
        severity: 'permanent',
        error: buildError(message, 550),
      };
    }
    case 'email.delivery_delayed':
      return {
        ...base,
        type: 'failed',
        severity: 'temporary',
        error: buildError('Delivery delayed', 450),
      };
    case 'email.failed':
      return {
        ...base,
        type: 'failed',
        severity: 'temporary',
        // Resend never reached a mail server, so there is no SMTP code
        error: {
          code: 0,
          message: `Failed: ${data.failed?.reason ?? 'unknown reason'}`.substring(0, 2000),
          enhancedCode: null,
        },
      };
    default:
      return null;
  }
}
