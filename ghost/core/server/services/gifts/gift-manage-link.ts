import crypto from 'crypto';
import { timingSafeStringEqual } from '../../../shared/timing-safe-string-equal';

// The buyer's private delivery details link. Its key is signed with the
// members link secret (as unsubscribe links are), so nobody can guess the
// link to someone else's gift. It's signed over the gift's id, not its gift
// link, so it keeps working if the gift link changes. The purpose prefix
// keeps these keys apart from other links signed with the same secret.

const PURPOSE = 'gift-delivery';

export const signGiftManageKey = (giftId: string, secret: string): string =>
  crypto.createHmac('sha256', secret).update(`${PURPOSE}:${giftId}`).digest('hex');

export const isValidGiftManageKey = (
  giftId: string,
  key: unknown,
  secret: string | null,
): boolean => Boolean(secret) && timingSafeStringEqual(signGiftManageKey(giftId, secret!), key);

/** Opens Portal's delivery details page, as reminder emails open #/portal/account. */
export const buildGiftManageUrl = (siteUrl: string, giftId: string, secret: string): string =>
  new URL(`#/portal/gift/manage/${giftId}/${signGiftManageKey(giftId, secret)}`, siteUrl).href;
