/**
 * @module
 * Checks the Svix signature Resend puts on every webhook delivery.
 * REF: https://resend.com/docs/webhooks/verify-webhooks-requests
 *
 * The signature is an HMAC-SHA256 of `${svix-id}.${svix-timestamp}.${body}`, keyed with the
 * base64 part of the `whsec_...` signing secret. `svix-signature` holds one or more
 * space-separated `v1,<base64>` values (several while a secret is rotated).
 */
import crypto from 'node:crypto';

/** A delivery signed further than this from now is refused, so a captured one can't be replayed later */
export const TIMESTAMP_TOLERANCE_SECONDS = 5 * 60;

type Headers = Record<string, string | string[] | undefined>;

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function verifyResendSignature({
  secret,
  rawBody,
  headers,
  now = Date.now(),
}: {
  /** The webhook signing secret, `whsec_...` */
  secret: string;
  /** The request body exactly as received */
  rawBody: Buffer | string;
  /** Lower-cased request headers */
  headers: Headers;
  /** Current time in milliseconds */
  now?: number;
}): boolean {
  const id = headerValue(headers['svix-id']);
  const timestamp = headerValue(headers['svix-timestamp']);
  const signatures = headerValue(headers['svix-signature']);
  if (!secret || !id || !timestamp || !signatures) {
    return false;
  }

  const seconds = Number(timestamp);
  if (!Number.isInteger(seconds) || Math.abs(now / 1000 - seconds) > TIMESTAMP_TOLERANCE_SECONDS) {
    return false;
  }

  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
  const expected = crypto
    .createHmac('sha256', key)
    .update(`${id}.${timestamp}.`)
    .update(body)
    .digest();

  return signatures.split(' ').some((entry) => {
    const [version, signature] = entry.split(',');
    if (version !== 'v1' || !signature) {
      return false;
    }
    const given = Buffer.from(signature, 'base64');
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  });
}
