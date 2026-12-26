import { PLAN_CHANGE_DISCOUNT_MARKER, type StripeSubscription } from '../../stripe-api-responses';
import type { WebhookOutcome } from '../../webhook/outcome';
import type { Subscription } from '../../webhook/webhook-event';
import { linkOrConflict, type SubscriptionLinks } from './link-subscription';

interface Member {
  id: string;
  get(attribute: 'status'): unknown;
}

/** The parts of the member repository a subscription event uses. */
interface MemberRepository extends SubscriptionLinks {
  get(filter: { customer_id: string } | { id: string }): Promise<Member | null>;
  removeComplimentarySubscription(data: { id: string }): Promise<unknown>;
}

/** The parts of the Stripe API a subscription event uses. */
interface SubscriptionApi {
  getSubscription(id: string): Promise<StripeSubscription>;
  removePlanChangeDiscount(id: string): Promise<unknown>;
}

export interface SubscriptionDeps {
  api: SubscriptionApi;
  memberRepository: MemberRepository;
}

/**
 * Handles a `customer.subscription.*` webhook event, which Stripe sends when a member's
 * subscription changes, by linking the subscription to the member whose Stripe customer it belongs
 * to, and removing their complimentary subscription once they're paid. The member repository saves
 * the subscription, fetching it from Stripe again. A subscription of a customer who isn't a member
 * is left alone.
 *
 * A subscription marked for its discount to be removed, by a change of plan made once its payment
 * was (see `PLAN_CHANGE_DISCOUNT_MARKER`), has it removed first, so the saved subscription is
 * without it.
 */
export async function saveSubscriptionChange(
  deps: SubscriptionDeps,
  { subscriptionId, customerId, prices, removeDiscount }: Subscription,
): Promise<WebhookOutcome> {
  const { api, memberRepository } = deps;
  const member = await memberRepository.get({ customer_id: customerId });
  if (!member) {
    return { result: 'handled' };
  }

  // The prices are counted on the event's own copy of the subscription, which Stripe sends
  // unchanged when it retries, so a retry can never succeed.
  if (prices !== 1) {
    return { result: 'refused', reason: 'unsupported_subscription', owner: 'site', retry: false };
  }

  if (removeDiscount) {
    await removePlanChangeDiscount(api, subscriptionId);
  }

  await linkOrConflict(memberRepository, {
    id: member.id,
    subscription: { id: subscriptionId, customer: customerId },
  });

  const updatedMember = await memberRepository.get({ id: member.id });
  if (updatedMember?.get('status') === 'paid') {
    await memberRepository.removeComplimentarySubscription({ id: member.id });
  }
  return { result: 'handled' };
}

/**
 * Removes the discount from a subscription marked for it, if the subscription is still marked.
 * The marker is read again from Stripe rather than from the event, which keeps the subscription as
 * it was when the event was sent: Stripe retries an event Ghost failed, for up to three days, and
 * by then the member may have taken a retention offer, which a retried event would otherwise
 * remove. Two deliveries that both find the marker both remove the discount, which is harmless.
 */
async function removePlanChangeDiscount(api: SubscriptionApi, subscriptionId: string) {
  const subscription = await api.getSubscription(subscriptionId);
  if (subscription.metadata?.[PLAN_CHANGE_DISCOUNT_MARKER] === 'true') {
    await api.removePlanChangeDiscount(subscriptionId);
  }
}
