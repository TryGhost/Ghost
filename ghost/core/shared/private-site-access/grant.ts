import crypto from 'crypto';
import { timingSafeStringEqual } from '../timing-safe-string-equal';

export const GRANT_LIFETIME_MS = 60 * 1000;

export type GrantKeys = {
  accessCode: string;
  secret: string;
};

export type Grant = {
  grant: string;
  expiresAt: number;
};

const NONCE_FORMAT = /^[0-9a-f]{32}$/;
const EXPIRY_FORMAT = /^[1-9]\d{0,14}$/;

function canSign({ accessCode, secret }: GrantKeys): boolean {
  return Boolean(secret) && accessCode.trim().length > 0;
}

// The label keeps a grant's signature distinct from the ghost-private cookie's hash,
// and signing the access code means a grant stops working when the code changes
function sign(expiry: number, nonce: string, { accessCode, secret }: GrantKeys): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`ghost-private-grant:${expiry}:${nonce}:${accessCode}`, 'utf8')
    .digest('hex');
}

export function createGrant(keys: GrantKeys, now = Date.now()): Grant | null {
  if (!canSign(keys)) {
    return null;
  }

  const expiresAt = now + GRANT_LIFETIME_MS;
  const nonce = crypto.randomBytes(16).toString('hex');

  return {
    grant: `${expiresAt}.${nonce}.${sign(expiresAt, nonce, keys)}`,
    expiresAt,
  };
}

export function isValidGrant(grant: unknown, keys: GrantKeys, now = Date.now()): boolean {
  if (typeof grant !== 'string' || !canSign(keys)) {
    return false;
  }

  const parts = grant.split('.');

  if (parts.length !== 3) {
    return false;
  }

  const [expiry, nonce, signature] = parts;

  if (!EXPIRY_FORMAT.test(expiry) || !NONCE_FORMAT.test(nonce)) {
    return false;
  }

  const expiresAt = Number(expiry);

  if (expiresAt <= now) {
    return false;
  }

  return timingSafeStringEqual(sign(expiresAt, nonce, keys), signature);
}
