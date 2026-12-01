import { z } from 'zod';
import { firstError } from '../../lib/first-error';
import { StripeRefusal, UNREADABLE_RESPONSE } from './stripe-api-responses';

/**
 * Who can fix a failed webhook event or a buyer's failed Checkout session:
 *
 * - `ghost`: the failure is a bug in Ghost, or hasn't been classified yet. That includes Stripe
 *   returning an object Ghost can't read, which means Ghost's expectations of Stripe are wrong.
 * - `dependency`: Stripe is unavailable, rate limits Ghost, or returns a lock timeout. Ghost chose
 *   Stripe as a dependency and retries these, so they count against Ghost's objectives.
 * - `site`: the publisher's setup caused the failure: their Stripe account, its connection to
 *   Ghost, or something they created in the Stripe dashboard.
 * - `buyer`: what the buyer typed caused the failure, such as an email address Stripe doesn't
 *   accept. The buyer can fix it by trying again.
 */
export type Owner = 'ghost' | 'dependency' | 'site' | 'buyer';

/** The reasons a webhook event or a buyer's Checkout session can fail, each with who can fix it. */
export const FAILURES = {
  webhook_secret_missing: 'site',
  signature_mismatch: 'site',
  stripe_access_revoked: 'site',
  stripe_unavailable: 'dependency',
  no_member_for_customer: 'site',
  unsupported_subscription: 'site',
  // A checkout whose buyer Ghost can't record anything under: a Stripe customer deleted, or left
  // without an email address, since the buyer paid, or a donation without the donor's email.
  unusable_customer: 'site',
  // Stripe refusing a request because of the publisher's Stripe account, or what the buyer typed
  // (see `REFUSALS`).
  customer_currency_mismatch: 'site',
  payment_methods_unavailable: 'site',
  live_charges_disabled: 'site',
  buyer_email_invalid: 'buyer',
  unreadable_stripe_response: 'ghost',
  unreadable_stripe_event: 'ghost',
  unclassified: 'ghost',
} as const satisfies Record<string, Owner>;

export type FailureReason = keyof typeof FAILURES;

export interface Failure {
  reason: FailureReason;
  owner: Owner;
}

/** The error codes Ghost sets on webhook errors whose reason it knows. */
export const FAILURE_CODES = {
  webhookSecretMissing: 'STRIPE_WEBHOOK_SECRET_MISSING',
  signatureMismatch: 'STRIPE_WEBHOOK_SIGNATURE_MISMATCH',
  noMemberForCustomer: 'STRIPE_WEBHOOK_NO_MEMBER_FOR_CUSTOMER',
  unsupportedSubscription: 'STRIPE_WEBHOOK_UNSUPPORTED_SUBSCRIPTION',
  unusableCustomer: 'STRIPE_WEBHOOK_UNUSABLE_CUSTOMER',
  unreadableEvent: 'STRIPE_WEBHOOK_UNREADABLE_EVENT',
} as const;

/**
 * The reason for each code Ghost sets: the webhook's own, and the Stripe client's code for a
 * response Ghost can't read.
 */
const REASON_OF_CODE: ReadonlyMap<string, FailureReason> = new Map([
  [FAILURE_CODES.webhookSecretMissing, 'webhook_secret_missing'],
  [FAILURE_CODES.signatureMismatch, 'signature_mismatch'],
  [FAILURE_CODES.noMemberForCustomer, 'no_member_for_customer'],
  [FAILURE_CODES.unsupportedSubscription, 'unsupported_subscription'],
  [FAILURE_CODES.unusableCustomer, 'unusable_customer'],
  [FAILURE_CODES.unreadableEvent, 'unreadable_stripe_event'],
  [UNREADABLE_RESPONSE, 'unreadable_stripe_response'],
]);

/**
 * The reason for each Stripe error class that Ghost can't fix. Stripe's client sets an error's
 * `type` to its class name. Any other class, such as an invalid request error, means Ghost sent
 * Stripe a bad request, unless it's one of the refusals in `REFUSALS`.
 */
const REASON_OF_STRIPE_ERROR: ReadonlyMap<string, FailureReason> = new Map([
  ['StripeAuthenticationError', 'stripe_access_revoked'],
  ['StripePermissionError', 'stripe_access_revoked'],
  ['StripeRateLimitError', 'stripe_unavailable'],
  ['StripeConnectionError', 'stripe_unavailable'],
  ['StripeAPIError', 'stripe_unavailable'],
]);

/**
 * One of Stripe's refusals, told apart by the code Stripe sets on it or, for a refusal without a
 * code, by the start of its message.
 */
type RefusalMatch =
  | { reason: FailureReason; code: string }
  | { reason: FailureReason; message: RegExp };

/**
 * Stripe's refusals of a buyer's Checkout session that Ghost can't fix, as Stripe sends them at
 * Ghost's pinned API version. Stripe sets a code only on the buyer's email, as measured in
 * Stripe's test mode, and production recorded the refusals about the publisher's Stripe account,
 * which test mode can't produce, without a code either. So those are told apart by the start of
 * their message. A refusal that Stripe rewords stops matching and counts as Ghost's again, so a
 * change in Stripe's wording shows on the objectives as Ghost's failures rather than hiding any.
 *
 * A price or product archived in Stripe isn't here: Ghost replaces a tier's archived price or
 * product before it creates a session, and could do the same for the donation price, so Stripe
 * refusing one is Ghost's to fix.
 */
const REFUSALS: readonly RefusalMatch[] = [
  { reason: 'buyer_email_invalid', code: 'email_invalid' },
  {
    // A buyer whose Stripe customer has paid in another currency than the price's, which Stripe
    // never changes, such as after the publisher changed a tier's currency.
    reason: 'customer_currency_mismatch',
    message: /^The currency of the selected prices \(\w+\) does not match the customer currency\b/,
  },
  {
    // No payment method the publisher has activated in Stripe takes the price's currency.
    reason: 'payment_methods_unavailable',
    message: /^No valid payment method types for this Checkout Session\b/,
  },
  {
    // A Stripe account that Stripe hasn't activated for live payments yet.
    reason: 'live_charges_disabled',
    message: /^Your account cannot currently make live charges\b/,
  },
];

/** The reason for Stripe's refusal of a request, when it's one of the refusals in `REFUSALS`. */
function refusalReason(err: unknown): FailureReason | undefined {
  const refusal = StripeRefusal.safeParse(err);
  if (!refusal.success) {
    return undefined;
  }
  const { code, message } = refusal.data;
  return REFUSALS.find((match) =>
    'code' in match ? match.code === code : !code && match.message.test(message ?? ''),
  )?.reason;
}

const Coded = z.object({ code: z.string() });
const StripeTyped = z.object({ type: z.string() });

/**
 * Classifies a failed webhook event or Checkout session by the error Ghost reads from what was
 * thrown (see `firstError`): by its code, which Ghost sets when it knows the reason, by Stripe's
 * refusal of the request (see `REFUSALS`), or by Stripe's error class. Any other error is
 * `unclassified` and counts as Ghost's, so a failure only stops counting against Ghost once the
 * code that throws it sets a reason, or its refusal is listed.
 */
export function classifyFailure(thrown: unknown): Failure {
  const err = firstError(thrown);
  const code = Coded.safeParse(err);
  const stripeError = StripeTyped.safeParse(err);
  const reason =
    (code.success ? REASON_OF_CODE.get(code.data.code) : undefined) ??
    refusalReason(err) ??
    (stripeError.success ? REASON_OF_STRIPE_ERROR.get(stripeError.data.type) : undefined) ??
    'unclassified';
  return { reason, owner: FAILURES[reason] };
}
