import { CHECKOUT_PORT } from '@tryghost/checkout';
import logging from '@tryghost/logging';
import { Attribution } from '../../../../lib/db-types/attribution';
import {
  canWelcomeEmailReplaceSignupPaidEmail,
  SIGNUP_CONTEXTS,
} from '../../../../lib/member-signup-contexts';
import type { MemberBindings, MetafieldPlan } from '../../../members-metafields';
import type { PendingCheckoutRepository } from '../../pending-checkouts/repository';
import type { StripeCustomer } from '../../stripe-api-responses';
import type {
  CheckoutCompletionAttempt,
  CheckoutWallet,
  CollectedPhoneOutcome,
  SignupRead,
  StripeTracking,
} from '../../tracking';
import { collectedOf } from '../../webhook/completed-session';
import { completingCheckout, type WebhookOutcome } from '../../webhook/outcome';
import type { Signup, SubscriptionCheckout } from '../../webhook/webhook-event';
import { linkOrConflict, type SubscriptionLinks } from './link-subscription';

/** A Stripe customer that Stripe still has: a deleted customer has only its id. */
type Customer = Exclude<StripeCustomer, { deleted: true }>;

/** The attributes of a member that a paid signup or upgrade reads. */
interface MemberAttributes {
  email: string;
  name: string | null;
  created_at: Date;
  status: string;
}

interface Member {
  id: string;
  get<Attribute extends keyof MemberAttributes>(attribute: Attribute): MemberAttributes[Attribute];
}

/** The parts of the member repository a paid signup or upgrade uses. */
interface MemberRepository extends SubscriptionLinks {
  get(filter: { email: string } | { id: string }): Promise<Member | null>;
  /**
   * Creates the member with their Stripe customer, and links each of the customer's
   * subscriptions. Without `newsletters`, the member gets the site's default newsletters.
   */
  create(member: {
    email: string;
    name: string | null;
    attribution: Attribution;
    newsletters?: { id: string }[];
    stripeCustomer: Customer;
    offerId: string | undefined;
  }): Promise<{ id: string }>;
  update(data: { name: string }, options: { id: string }): Promise<unknown>;
  upsertCustomer(customer: {
    customer_id: string;
    member_id: string;
    name: string | null | undefined;
    email: string;
  }): Promise<unknown>;
  removeComplimentarySubscription(data: { id: string }): Promise<unknown>;
}

export interface SubscriptionCheckoutDeps {
  api: {
    getCustomer(id: string, options: { expand: string[] }): Promise<StripeCustomer>;
  };
  memberRepository: MemberRepository;
  /** Sends a new paid member the email that signs them in. */
  sendSignupEmail(email: string): Promise<unknown>;
  /** Whether the site's welcome email for new paid members is on. */
  isPaidWelcomeEmailActive(): Promise<boolean>;
  metafieldBindings: Pick<MemberBindings, 'planThrough'>;
  memberBREADService: {
    updateWithMetafields(
      data: object,
      options: { id: string },
      plans: MetafieldPlan[],
    ): Promise<unknown>;
  };
  tracking: Pick<StripeTracking, 'checkoutCompletion' | 'collectedPhone'>;
  pendingCheckouts: Pick<PendingCheckoutRepository, 'get'>;
}

/**
 * Whether a paid signup or upgrade sends the buyer the signup email, which signs them in:
 *
 * - `send`: Ghost marked the buyer as having no sure way to sign in, as a direct checkout without
 *   Portal's signup gives none, or the checkout has no signup context, as one opened by an older
 *   Ghost version, or one whose pending checkout Ghost can't read back.
 * - `unless_welcome_email`: only while the site's paid welcome email is off. The buyer can already
 *   sign in, signed in before the checkout or with the magic link Portal sent before it, and the
 *   welcome email greets them instead.
 * - `none`: an upgrade, whose buyer is a member who can already sign in.
 */
type SignupEmail = 'send' | 'unless_welcome_email' | 'none';

/**
 * Whether a paid signup or upgrade sends the signup email (see `SignupEmail`). Portal marks an
 * upgrade and Ghost sets the signup context, so a buyer Ghost marked as having no sure way to sign
 * in gets the email even on an upgrade.
 */
function signupEmailFor({
  upgrade,
  signupContext,
}: Pick<Signup, 'upgrade' | 'signupContext'>): SignupEmail {
  if (upgrade && signupContext !== SIGNUP_CONTEXTS.NEEDS_MAGIC_LINK_EMAIL) {
    return 'none';
  }
  return canWelcomeEmailReplaceSignupPaidEmail(signupContext ?? undefined)
    ? 'unless_welcome_email'
    : 'send';
}

/**
 * The name on the card that pays the customer's first subscription, which Ghost fetches with the
 * customer, when Stripe has one.
 */
function cardholderOf(customer: Customer): string | null | undefined {
  const method = customer.subscriptions.data[0]?.default_payment_method;
  return typeof method === 'object' ? method?.billing_details.name : undefined;
}

/**
 * The wallet the buyer paid for the checkout's subscription with, as Stripe names it, such as
 * `apple_pay` or `google_pay`: `none` for a card or another method, and `unknown` when the
 * customer's subscriptions don't include it, as Stripe lists only some. Read from the payment
 * method the customer is fetched with, so it costs no request of its own.
 */
function walletOf(customer: Customer, subscriptionId: string | null): CheckoutWallet {
  const subscription = customer.subscriptions.data.find(({ id }) => id === subscriptionId);
  if (!subscription) {
    return 'unknown';
  }
  const method = subscription.default_payment_method;
  return (typeof method === 'object' && method?.card?.wallet?.type) || 'none';
}

/**
 * What became of the phone number a checkout collected, from what its bindings kept and refused,
 * a refusal naming the phone's port or a part of its value.
 */
function phoneOutcome(
  kept: ReadonlySet<string>,
  refused: readonly { property: string }[],
): CollectedPhoneOutcome {
  const port = CHECKOUT_PORT.phone;
  if (!kept.has(port)) {
    return 'no_destination';
  }
  const ofPhone = ({ property }: { property: string }) =>
    property === port || property.startsWith(`${port}.`);
  return refused.some(ofPhone) ? 'refused' : 'saved';
}

/**
 * A pending checkout outlives every event Stripe can send about it, so one that's missing was
 * opened by another site with this site's uuid, such as a copy of it, or written by a later version
 * of Ghost before a downgrade. The buyer has paid, and failing the event would only make Stripe
 * retry it until it gives up, so they become a member on the site's defaults and get the signup
 * email, which signs them in.
 */
async function signupOf(
  deps: Pick<SubscriptionCheckoutDeps, 'pendingCheckouts'>,
  { signup: source, sessionId }: SubscriptionCheckout,
): Promise<{ read: SignupRead; signup: Signup }> {
  if (!('checkoutId' in source)) {
    return source;
  }
  const signup = await deps.pendingCheckouts.get(source.checkoutId);
  if (signup) {
    return { read: 'pending_checkout', signup };
  }
  logging.error(
    {
      event: { name: 'stripe_checkout.pending_checkout.missing' },
      checkout_id: source.checkoutId,
      session_id: sessionId,
    },
    "Completed a checkout on the site's defaults, as Ghost can't read back what its buyer gave",
  );
  return {
    read: 'missing',
    signup: {
      upgrade: false,
      signupContext: null,
      name: null,
      newsletters: null,
      offerId: null,
      attribution: Attribution.parse({}),
    },
  };
}

/**
 * Completes a paid signup or upgrade from a Checkout session in `subscription` mode: makes the
 * buyer a paid member, or links the subscription to the member who bought it, saves what the
 * checkout collected, and sends the signup email. Records a `stripe_checkout.complete` span.
 */
export async function completeSubscriptionCheckout(
  deps: SubscriptionCheckoutDeps,
  checkout: SubscriptionCheckout,
): Promise<WebhookOutcome> {
  return completingCheckout(deps.tracking, (attempt) => {
    attempt.completing('subscription');
    return complete(deps, checkout, attempt);
  });
}

async function complete(
  deps: SubscriptionCheckoutDeps,
  checkout: SubscriptionCheckout,
  attempt: CheckoutCompletionAttempt,
): Promise<WebhookOutcome> {
  const { api, memberRepository } = deps;
  const { read, signup } = await signupOf(deps, checkout);
  attempt.readingSignup(read);
  const customer = await api.getCustomer(checkout.customerId, {
    expand: ['subscriptions.data.default_payment_method'],
  });
  // A member is saved under an email address. Stripe Checkout collects one for every
  // subscription, so this refuses only a customer deleted, or left without one, since. Ghost
  // fetches the customer again on each attempt, so Stripe is asked to retry while the publisher
  // can still give the customer an email address. A deleted customer never comes back.
  if (customer.deleted) {
    return { result: 'refused', reason: 'unusable_customer', owner: 'site', retry: false };
  }
  if (!customer.email) {
    return { result: 'refused', reason: 'unusable_customer', owner: 'site', retry: true };
  }
  // Members are saved with trimmed emails; one saved before trimming can have the padded one.
  const email = customer.email.trim();
  const member =
    (await memberRepository.get({ email })) ??
    (email === customer.email ? null : await memberRepository.get({ email: customer.email }));

  // A Portal signup's success link is a magic link that creates the member when the buyer
  // lands back on the site, which can happen before this event arrives. That member was
  // still created by this checkout, so only one created before it started counts.
  const memberPreexisted =
    member !== null && member.get('created_at').getTime() < checkout.createdAt * 1000;
  // Typing an email address into a checkout doesn't prove owning it, so a checkout an existing
  // member didn't start signed in links their subscription and saves what it collected into
  // custom fields, but can't change their name.
  const buyerVerified =
    !memberPreexisted || signup.signupContext === SIGNUP_CONTEXTS.ALREADY_AUTHENTICATED;
  attempt.buying({ existing: memberPreexisted, verified: buyerVerified });

  const memberId = member
    ? await linkSubscriptions(deps, member, customer, email, signup, buyerVerified)
    : await createPaidMember(deps, customer, email, signup);

  // After the subscription work and apart from it: a throw here would fail the webhook, and
  // Stripe's retry could repeat the payment work.
  await saveCollected(deps, memberId, checkout, {
    wallet: walletOf(customer, checkout.subscriptionId),
    attempt,
  });

  const signupEmail = signupEmailFor(signup);
  if (
    signupEmail === 'send' ||
    (signupEmail === 'unless_welcome_email' && !(await deps.isPaidWelcomeEmailActive()))
  ) {
    // Not awaited: the checkout is complete whether or not the email goes out. An existing
    // member's link goes to their stored address: the lookup by the customer's address also
    // matches spellings that differ in accents or `ß`, which are other mailboxes.
    void deps.sendSignupEmail(member ? member.get('email') : email);
  }
  return { result: 'handled' };
}

/**
 * Makes the buyer a paid member with their Stripe customer, under the name they gave the site's
 * signup form, or else the cardholder's.
 */
async function createPaidMember(
  deps: Pick<SubscriptionCheckoutDeps, 'memberRepository'>,
  customer: Customer,
  email: string,
  signup: Signup,
) {
  const member = await deps.memberRepository.create({
    email,
    name: signup.name || cardholderOf(customer) || null,
    attribution: signup.attribution,
    ...(signup.newsletters ? { newsletters: signup.newsletters } : {}),
    stripeCustomer: customer,
    offerId: signup.offerId ?? undefined,
  });
  return member.id;
}

/**
 * Links the customer's subscriptions to the member who bought them, and removes the member's
 * complimentary subscription once they're paid. A member without a name gets the cardholder's,
 * when the buyer proved they're the member.
 */
async function linkSubscriptions(
  deps: Pick<SubscriptionCheckoutDeps, 'memberRepository'>,
  member: Member,
  customer: Customer,
  email: string,
  signup: Signup,
  buyerVerified: boolean,
) {
  const { memberRepository } = deps;
  const cardholder = cardholderOf(customer);
  if (buyerVerified && cardholder && !member.get('name')) {
    await memberRepository.update({ name: cardholder }, { id: member.id });
  }

  await memberRepository.upsertCustomer({
    customer_id: customer.id,
    member_id: member.id,
    name: customer.name,
    email,
  });

  for (const subscription of customer.subscriptions.data) {
    await linkOrConflict(memberRepository, {
      id: member.id,
      subscription,
      offerId: signup.offerId ?? undefined,
      attribution: signup.attribution,
    });
  }

  const updatedMember = await memberRepository.get({ id: member.id });
  if (updatedMember?.get('status') === 'paid') {
    await memberRepository.removeComplimentarySubscription({ id: member.id });
  }
  return member.id;
}

/**
 * Saves what a checkout asked the buyer for into the custom fields the site's config names.
 * They're saved for every buyer, including an existing member who checked out without signing
 * in: what the checkout collected only ever goes into custom fields, and never changes the
 * member's name or email.
 *
 * Never throws: a failed webhook makes Stripe retry it, which could repeat the payment work.
 */
async function saveCollected(
  deps: Pick<SubscriptionCheckoutDeps, 'metafieldBindings' | 'memberBREADService' | 'tracking'>,
  memberId: string,
  { collected, sessionId }: SubscriptionCheckout,
  { wallet, attempt }: { wallet: CheckoutWallet; attempt: CheckoutCompletionAttempt },
) {
  try {
    const { answers, phone } = collectedOf(collected);
    if (answers.length === 0) {
      return;
    }
    attempt.collecting(answers);
    // Each value recorded against the binding that routed it, and what a field refuses is
    // logged rather than thrown, as the money is already taken: the rest are still saved.
    const { plans, refused, kept } = await deps.metafieldBindings.planThrough(answers, {
      type: 'binding',
    });
    attempt.saving({ kept, refused });
    if (plans.length > 0) {
      // Through the members service, like any other edit, so the change reaches webhooks.
      await deps.memberBREADService.updateWithMetafields({}, { id: memberId }, plans);
    }
    if (kept.size === 0) {
      // The checkout asked, but collection was switched off or its fields deleted since.
      logging.warn(
        {
          event: { name: 'stripe_checkout.collection.no_destination' },
          member_id: memberId,
          session_id: sessionId,
        },
        'Dropped what a checkout collected, as no custom field takes it now',
      );
    }
    if (refused.length > 0) {
      // Named by port and part, never with what was given, which is the member's.
      logging.error(
        {
          event: { name: 'stripe_checkout.collection.refused' },
          refused: refused.map(({ property }) => property),
          member_id: memberId,
          session_id: sessionId,
        },
        'Saved what a checkout collected, apart from what its custom fields refused',
      );
    }
    // Counted so how often a wallet's number needs a country to be read, and what then becomes
    // of it, can be watched.
    if (phone) {
      deps.tracking.collectedPhone({ wallet, phone, outcome: phoneOutcome(kept, refused) });
    }
  } catch (err) {
    attempt.failing();
    logging.error(
      {
        event: { name: 'stripe_checkout.collection.save_failed' },
        err,
        member_id: memberId,
        session_id: sessionId,
      },
      'Failed to save what a checkout collected',
    );
  }
}
