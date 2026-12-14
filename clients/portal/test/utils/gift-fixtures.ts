import type { GiftRedemption } from '../../src/utils/api';
/** A gift as the members API's gift redemption endpoints describe it, with `gift` applied. */
export function getGiftRedemptionData(gift: Partial<GiftRedemption> = {}): GiftRedemption {
  return {
    token: 'gift-token-123',
    cadence: 'year',
    duration: 1,
    currency: 'usd',
    amount: 5000,
    buyer_name: null,
    recipient_name: null,
    recipient_email: null,
    message: null,
    expires_at: '2030-01-01T00:00:00.000Z',
    consumes_at: null,
    tier: { id: 'tier-gift', name: 'Bronze', description: null, benefits: [] },
    ...gift,
  };
}
