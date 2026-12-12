import type { trackOutcome as recordOutcome } from '../../lib/tracing/outcome';
import type { Tracer } from '../../lib/tracing/tracer';

export type GiftRedemptionRefusalReason =
  | 'gift_not_found'
  | 'gift_redeemed'
  | 'gift_consumed'
  | 'gift_expired'
  | 'gift_refunded'
  | 'member_already_paid';

const REFUSAL_OF_CODE = new Map<string, GiftRedemptionRefusalReason>([
  ['GIFT_NOT_FOUND', 'gift_not_found'],
  ['GIFT_REDEEMED', 'gift_redeemed'],
  ['GIFT_CONSUMED', 'gift_consumed'],
  ['GIFT_EXPIRED', 'gift_expired'],
  ['GIFT_REFUNDED', 'gift_refunded'],
  ['GIFT_PAID_MEMBER', 'member_already_paid'],
]);

const refusalOf = (err: unknown) =>
  err instanceof Error && 'code' in err && typeof err.code === 'string'
    ? REFUSAL_OF_CODE.get(err.code)
    : undefined;

export type GiftsTracking = ReturnType<typeof giftsTracking>;

export function giftsTracking({
  tracer,
  trackOutcome,
}: {
  tracer: Tracer;
  trackOutcome: typeof recordOutcome;
}) {
  return {
    async redemption<Redemption>(
      { newMember }: { newMember: boolean },
      redeem: () => Promise<Redemption>,
    ): Promise<Redemption> {
      const reported = await trackOutcome(tracer, 'members.gift.redeem', async (span) => {
        span.setAttribute('member', newMember ? 'new' : 'existing');
        try {
          return { result: 'handled', redemption: await redeem() } as const;
        } catch (err) {
          const reason = refusalOf(err);
          if (reason === undefined) {
            throw err;
          }
          return { result: 'refused', reason, owner: 'buyer', error: err } as const;
        }
      });
      if (reported.result === 'refused') {
        throw reported.error;
      }
      return reported.redemption;
    },
  };
}
