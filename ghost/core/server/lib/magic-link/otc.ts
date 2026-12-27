import { z } from 'zod';

export const MAGIC_LINK_TOKEN_VALIDITY = 24 * 60 * 60 * 1000;

// References are issued by crypto.randomUUID(). Reject alternative spellings
// before they can become distinct rate-limit keys for the same database row.
const otcReference = z.uuid({ version: 'v4' }).lowercase();

export function isOTCReference(value: unknown): value is string {
  return otcReference.safeParse(value).success;
}

export function isOTC(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9]{6}$/.test(value);
}
