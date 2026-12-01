import { stripeRefusalOf, type StripeRefusalKind } from '../stripe-refusals';
import type { CheckoutCompletionAttempt, StripeTracking } from '../tracking';
import type { IgnoreReason } from './webhook-event';

/**
 * Why the webhook refuses a request, each owned by the site, as Ghost can't put any of them right:
 *
 * - `webhook_secret_missing`: the site has no webhook secret to check the request's signature
 *   with.
 * - `signature_mismatch`: the request's signature doesn't show that Stripe sent it to this site,
 *   as when it's signed with the secret of another endpoint.
 * - `stripe_access_revoked`: Stripe refuses Ghost's access to the publisher's Stripe account.
 * - `no_member_for_customer`: Ghost records a paid invoice for one of the site's tiers against the
 *   member with its Stripe customer, and no member has it. For a subscription's first invoice,
 *   that's usually because the checkout that makes the buyer a member hasn't arrived yet, which
 *   resolves itself when it does.
 * - `unsupported_subscription`: a subscription with other than one price, such as one the
 *   publisher created in the Stripe dashboard. Ghost supports one price only.
 * - `unusable_customer`: a checkout whose buyer Ghost can't record anything under: a Stripe
 *   customer deleted, or left without an email address, since the buyer paid, or a donation
 *   without the donor's email.
 */
export type WebhookRefusalReason = RetriedReason | 'unsupported_subscription';

/**
 * The reasons the webhook can ask Stripe to send a refused event again for. A subscription's
 * prices are counted on the event's own copy of it, which a retry sends unchanged, so the
 * webhook never retries `unsupported_subscription`.
 */
export type RetriedReason =
  | 'webhook_secret_missing'
  | 'signature_mismatch'
  | 'stripe_access_revoked'
  | 'no_member_for_customer'
  | 'unusable_customer';

/**
 * The webhook refusing a request (see `WebhookRefusalReason`). `retry` says whether Ghost asks
 * Stripe to send the event again, which it does only when a later attempt could succeed without
 * Ghost changing, such as once the checkout that makes the buyer a member has arrived.
 */
export type WebhookRefusal =
  | { result: 'refused'; reason: WebhookRefusalReason; owner: 'site'; retry: false }
  | { result: 'refused'; reason: RetriedReason; owner: 'site'; retry: true };

/** What the webhook did with a request (see `Outcome`). */
export type WebhookOutcome =
  | { result: 'handled' }
  | { result: 'ignored'; reason: IgnoreReason }
  | WebhookRefusal;

/**
 * The webhook's refusal for each of Stripe's refusals that Ghost recognises. It's the same for
 * every command: what Ghost asks Stripe for while it handles an event doesn't change who can put
 * the refusal right, or whether a retry could succeed.
 *
 * - `access_revoked`: Stripe is asked to send the event again, as it can succeed once the
 *   publisher connects Ghost to their Stripe account again.
 */
const REFUSAL_OF: Record<StripeRefusalKind, WebhookRefusal | 'unexpected'> = {
  access_revoked: {
    result: 'refused',
    reason: 'stripe_access_revoked',
    owner: 'site',
    retry: true,
  },
  customer_currency_mismatch: 'unexpected',
  payment_methods_unavailable: 'unexpected',
  live_charges_disabled: 'unexpected',
  email_invalid: 'unexpected',
};

/**
 * Runs `handle`, the work of a webhook command, and returns the webhook's refusal when Stripe
 * refuses a request Ghost makes while it runs (see `REFUSAL_OF`). Any other error is rethrown, as
 * Ghost didn't expect it. The webhook controller runs every command through this, and every
 * checkout completes through it too (see `completingCheckout`).
 */
export async function answeringStripeRefusals(
  handle: () => Promise<WebhookOutcome>,
): Promise<WebhookOutcome> {
  try {
    return await handle();
  } catch (err) {
    const refusal = stripeRefusalOf(err, REFUSAL_OF);
    if (refusal === undefined) {
      throw err;
    }
    return refusal;
  }
}

/**
 * Completes a checkout within its `stripe_checkout.complete` span (see
 * `StripeTracking.checkoutCompletion`), answering Stripe's refusals inside the span, so the span
 * records a refusal as the webhook's does.
 */
export function completingCheckout(
  tracking: Pick<StripeTracking, 'checkoutCompletion'>,
  complete: (attempt: CheckoutCompletionAttempt) => Promise<WebhookOutcome>,
): Promise<WebhookOutcome> {
  return tracking.checkoutCompletion((attempt) => answeringStripeRefusals(() => complete(attempt)));
}
