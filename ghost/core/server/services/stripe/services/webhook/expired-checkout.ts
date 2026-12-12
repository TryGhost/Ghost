import type { StripeTracking } from '../../tracking';
import type { WebhookOutcome } from '../../webhook/outcome';
import type { ExpiredCheckout } from '../../webhook/webhook-event';

export interface ExpiredCheckoutDeps {
  tracking: Pick<StripeTracking, 'checkoutExpired'>;
}

export async function recordExpiredCheckout(
  deps: ExpiredCheckoutDeps,
  { type }: ExpiredCheckout,
): Promise<WebhookOutcome> {
  deps.tracking.checkoutExpired(type);
  return { result: 'handled' };
}
