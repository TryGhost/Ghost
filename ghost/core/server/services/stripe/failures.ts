import { z } from 'zod';
import { firstError } from '../../lib/first-error';
import type { FailureOwner, Failure as SpanFailure } from '../../lib/tracing/outcome';
import { UNREADABLE_RESPONSE } from './stripe-api-responses';

/**
 * The reasons an error can fail a webhook event or a buyer's Checkout session, each with who can
 * fix it (see `FailureOwner`). Stripe returning an object Ghost can't read is Ghost's, as it means
 * Ghost's expectations of Stripe are wrong. Stripe being unavailable, rate limiting Ghost, or
 * returning a lock timeout is the dependency's. The webhook reports its refusals as outcomes
 * instead (see `WebhookOutcome`), so an error fails an event only when Ghost didn't expect it.
 */
export const FAILURES = {
  stripe_unavailable: 'dependency',
  unreadable_stripe_response: 'ghost',
  unreadable_stripe_event: 'ghost',
  unclassified: 'ghost',
} as const satisfies Record<string, FailureOwner>;

export type FailureReason = keyof typeof FAILURES;

export type Failure = SpanFailure<FailureReason>;

/**
 * The codes Ghost sets on the webhook's errors that something reads: the webhook manager's error
 * for a site without a webhook secret, which the webhook refuses the request for, and the error
 * for an event Ghost can't read.
 */
export const FAILURE_CODES = {
  webhookSecretMissing: 'STRIPE_WEBHOOK_SECRET_MISSING',
  unreadableEvent: 'STRIPE_WEBHOOK_UNREADABLE_EVENT',
} as const;

/**
 * The reason for each code Ghost sets on an error: the webhook's for an event Ghost can't read,
 * and the Stripe client's for a response Ghost can't read.
 */
const REASON_OF_CODE: ReadonlyMap<string, FailureReason> = new Map([
  [FAILURE_CODES.unreadableEvent, 'unreadable_stripe_event'],
  [UNREADABLE_RESPONSE, 'unreadable_stripe_response'],
]);

/**
 * The reason for each Stripe error class that means Stripe is unavailable. Stripe's client sets
 * an error's `type` to its class name. Any other class, such as an invalid request error, means
 * Ghost sent Stripe a bad request, unless it's one of Stripe's refusals (see `stripeRefusalOf`).
 */
const REASON_OF_STRIPE_ERROR: ReadonlyMap<string, FailureReason> = new Map([
  ['StripeRateLimitError', 'stripe_unavailable'],
  ['StripeConnectionError', 'stripe_unavailable'],
  ['StripeAPIError', 'stripe_unavailable'],
]);

const Coded = z.object({ code: z.string() });
const StripeTyped = z.object({ type: z.string() });

/**
 * Classifies a failed webhook event or Checkout session by the error Ghost reads from what was
 * thrown (see `firstError`): by its code, which Ghost sets when it knows the reason, or by Stripe's
 * error class. Any other error is `unclassified` and counts as Ghost's, so a failure only stops
 * counting against Ghost once the code that throws it sets a reason.
 */
export function classifyFailure(thrown: unknown): Failure {
  const err = firstError(thrown);
  const code = Coded.safeParse(err);
  const stripeError = StripeTyped.safeParse(err);
  const reason =
    (code.success ? REASON_OF_CODE.get(code.data.code) : undefined) ??
    (stripeError.success ? REASON_OF_STRIPE_ERROR.get(stripeError.data.type) : undefined) ??
    'unclassified';
  return { reason, owner: FAILURES[reason] };
}
