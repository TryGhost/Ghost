import errors from '@tryghost/errors';
import { z } from 'zod';
import { Attribution } from '../../../../lib/db-types/attribution';
import { DbJson } from '../../../../lib/db-types/json';
import type { SignupContext } from '../../../../lib/member-signup-contexts';
import { AttributionMetadata, StripeAttribution } from '../../../stripe/attribution-metadata';
import { PENDING_CHECKOUT_KEY, PendingCheckout } from '../../../stripe/pending-checkouts/models';
import type { PendingCheckoutRepository } from '../../../stripe/pending-checkouts/repository';

/**
 * Besides attribution, the request keys that don't pass on to Stripe: those the Stripe webhook
 * trusts as Ghost's own, and the pages the buyer visited.
 */
const GhostMetadata = z.looseObject({
  ghost_donation: z.unknown().optional(),
  ghost_gift: z.unknown().optional(),
  ghost_gift_id: z.unknown().optional(),
  ghost_site_uuid: z.unknown().optional(),
  ghostSignupContext: z.unknown().optional(),
  [PENDING_CHECKOUT_KEY]: z.unknown().optional(),
  urlHistory: z.unknown().optional(),
});

const SubscriptionMetadata = GhostMetadata.extend({
  name: z
    .string()
    .optional()
    .catch(undefined)
    .transform((name) => (name?.trim() ? name : null)),
  // Portal sends the chosen newsletters as JSON text listing them by name. JSON that isn't such a
  // list, or an empty value, is no choice.
  newsletters: z.preprocess(
    (given) => given || undefined,
    DbJson(
      z
        .array(z.object({ name: z.string().optional() }))
        .nullable()
        .catch(null),
      {
        message: "The checkout's newsletters are not JSON.",
      },
    ).optional(),
  ),
  checkoutType: z.string().optional().catch(undefined),
  // A client's `offer` is dropped, as the offer comes from the request's `offerId`.
  offer: z.unknown().optional(),
});

function passedOn(metadata: Record<string, unknown>, schema: { shape: object }) {
  return Object.fromEntries(
    Object.entries(metadata).filter(
      ([key]) => !(key in schema.shape) && !(key in AttributionMetadata.shape),
    ),
  );
}

export const SubscriptionCheckoutRequest = SubscriptionMetadata.transform(
  ({ name, newsletters, checkoutType, urlHistory, ...rest }) => ({
    name,
    newsletters,
    upgrade: checkoutType === 'upgrade',
    urlHistory,
    passOn: passedOn(rest, SubscriptionMetadata),
  }),
);

export const DonationCheckoutRequest = GhostMetadata.transform(({ urlHistory, ...rest }) => ({
  urlHistory,
  passOn: passedOn(rest, GhostMetadata),
}));

export function readCheckoutRequest<Request extends z.ZodType>(
  schema: Request,
  metadata: unknown,
): z.output<Request> {
  const read = schema.safeParse(metadata);
  if (!read.success) {
    throw new errors.BadRequestError({
      message: 'Bad Request.',
      context: `The checkout's metadata can't be read: ${z.prettifyError(read.error)}`,
    });
  }
  return read.data;
}

export async function startSubscriptionCheckout(
  pendingCheckouts: Pick<PendingCheckoutRepository, 'create'>,
  {
    request,
    signupContext,
    newsletters,
    offerId,
    attribution,
  }: {
    request: z.output<typeof SubscriptionCheckoutRequest>;
    signupContext: SignupContext;
    newsletters: { id: string }[] | undefined;
    offerId: string | null;
    attribution: z.input<typeof Attribution>;
  },
) {
  const checkout = PendingCheckout.parse({
    signupContext,
    upgrade: request.upgrade,
    name: request.name,
    newsletters: newsletters ?? null,
    offerId,
    attribution,
  } satisfies z.input<typeof PendingCheckout>);
  const id = await pendingCheckouts.create(checkout);
  return {
    metadata: { ...request.passOn, [PENDING_CHECKOUT_KEY]: id },
    // Ghost reads it back when it links a subscription it saw no checkout for.
    subscriptionMetadata: z.encode(StripeAttribution, checkout.attribution),
  };
}

/**
 * A donation has no pending checkout: its session's metadata carries where the donor came from,
 * which the webhook reads back.
 */
export function donationMetadataOf(
  { passOn }: z.output<typeof DonationCheckoutRequest>,
  attribution: z.input<typeof Attribution>,
) {
  return { ...passOn, ...z.encode(StripeAttribution, Attribution.parse(attribution)) };
}
