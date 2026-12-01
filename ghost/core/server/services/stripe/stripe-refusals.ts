import { z } from 'zod';
import { firstError } from '../../lib/first-error';
import { StripeRefusal } from './stripe-api-responses';

/**
 * Each of Stripe's refusals that Ghost handles as a value, with the error Stripe's client throws
 * for it. Each is a reason Stripe gives for turning a request down that Ghost can't put right
 * itself:
 *
 * - `access_revoked`: Stripe no longer accepts the key Ghost holds for the publisher's Stripe
 *   account, as when the publisher disconnected Ghost in Stripe or the key expired. Stripe's
 *   client names an error's class in `type`, and throws an authentication error when Stripe no
 *   longer accepts the key, and a permission error when the key has lost its access to the
 *   account.
 */
const RECOGNISED = [
  {
    kind: 'access_revoked',
    error: z.object({ type: z.enum(['StripeAuthenticationError', 'StripePermissionError']) }),
  },
  {
    kind: 'customer_currency_mismatch',
    error: StripeRefusal.extend({
      message: z
        .string()
        .regex(
          /^The currency of the selected prices \(\w+\) does not match the customer currency\b/,
        ),
    }),
  },
  {
    kind: 'payment_methods_unavailable',
    error: StripeRefusal.extend({
      message: z.string().regex(/^No valid payment method types for this Checkout Session\b/),
    }),
  },
  {
    kind: 'live_charges_disabled',
    error: StripeRefusal.extend({
      message: z.string().regex(/^Your account cannot currently make live charges\b/),
    }),
  },
  { kind: 'email_invalid', error: StripeRefusal.extend({ code: z.literal('email_invalid') }) },
] as const;

/**
 * The refusals Stripe sends that Ghost recognises (see `RECOGNISED`). What a refusal means depends
 * on what Ghost asked Stripe for, so each flow that calls Stripe maps every kind to its own
 * outcome, and adding a kind fails the type check of each flow until it does.
 */
export type StripeRefusalKind = (typeof RECOGNISED)[number]['kind'];

/**
 * The flow's refusal in `refusals` for the one of Stripe's refusals the error Ghost reads from what
 * was thrown is (see `firstError`), or undefined for any other error, such as Stripe being
 * unavailable, which stays an error.
 */
export function stripeRefusalOf<Refusal>(
  thrown: unknown,
  refusals: Record<StripeRefusalKind, Refusal | 'unexpected'>,
): Refusal | undefined {
  const err = firstError(thrown);
  const kind = RECOGNISED.find(({ error }) => error.safeParse(err).success)?.kind;
  const refusal = kind === undefined ? 'unexpected' : refusals[kind];
  return refusal === 'unexpected' ? undefined : refusal;
}
