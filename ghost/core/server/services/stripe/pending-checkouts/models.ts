import { z } from 'zod';
import tables from '../../../data/schema/schema';
import { Attribution } from '../../../lib/db-types/attribution';
import { fitted } from '../../../lib/db-types/text';
import { SIGNUP_CONTEXTS } from '../../../lib/member-signup-contexts';

export const PENDING_CHECKOUT_KEY = 'ghost_checkout_id';

/**
 * How long Ghost keeps a pending checkout: the day a Checkout session can stay open, then the 30
 * days Stripe can still send, or be asked to resend, an event about it.
 */
export const PENDING_CHECKOUT_LIFETIME = 31 * 24 * 60 * 60 * 1000;

/**
 * What a paid signup or upgrade's buyer gave when they started the checkout. `newsletters` is null
 * when the signup form offered no choice, so the member gets the site's default newsletters. The
 * name and attribution come from the buyer's browser with no length limit, so each is cut to the
 * column Ghost saves it in, which also bounds the payload.
 *
 * A record outlives a deploy by up to 31 days, so a field added here must be optional or have a
 * default. Otherwise every checkout started before the deploy can't be read, and its buyer becomes
 * a member on the site's defaults.
 */
export const PendingCheckout = z.object({
  signupContext: z.enum(SIGNUP_CONTEXTS),
  upgrade: z.boolean(),
  name: fitted(tables.members.name.maxlength).nullable(),
  newsletters: z.array(z.object({ id: z.string() })).nullable(),
  offerId: z.string().nullable(),
  attribution: Attribution,
});
export type PendingCheckout = z.output<typeof PendingCheckout>;
