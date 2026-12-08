/**
 * Codecs for single fields of Stripe objects, shared by every place Stripe's data enters Ghost:
 * the webhook's event readers and the Stripe client's response schemas.
 */
import { z } from 'zod';
import tables from '../../data/schema/schema';
import { fitted } from '../../lib/db-types/text';

/**
 * The longest name Ghost stores for a person from Stripe: the shortest of the name columns those
 * names are saved to, which are the member's, their Stripe customer's and a donation's.
 */
const NAME_LENGTH = Math.min(
  tables.members.name.maxlength,
  tables.members_stripe_customers.name.maxlength,
  tables.donation_payment_events.name.maxlength,
);

/**
 * A name from Stripe, cut to the length Ghost stores. Stripe accepts longer names than Ghost, and
 * nobody in Ghost can shorten one: the buyer has already paid when the webhook arrives, and staff
 * linking a Stripe customer to a member didn't write its name. Refusing the name would fail the
 * webhook on every retry, or the link. That includes the name a buyer typed into the site's signup
 * form when a Checkout session's metadata carries it. Names entered in Admin or through the Admin
 * API are still refused when they're too long.
 */
export const StripeName = fitted(NAME_LENGTH);

/** A time Stripe sends as a timestamp in seconds, read as a date. */
export const StripeTimestamp = z.number().transform((seconds) => new Date(seconds * 1000));

/**
 * A reference from one Stripe object to another, such as a subscription's customer: the other
 * object's id, or the object itself when the request expanded it. Ghost reads only the id.
 */
export const ExpandableId = z
  .union([z.string(), z.object({ id: z.string() }).loose()])
  .transform((reference) => (typeof reference === 'string' ? reference : reference.id));
