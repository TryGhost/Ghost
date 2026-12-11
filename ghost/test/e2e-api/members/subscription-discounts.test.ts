/**
 * What a member's own changes to their paid subscription do to its discount, made through Portal's
 * members API and read back through the Admin API and from Stripe: a change of plan removes the
 * discount, asking for the plan the subscription is already on changes nothing, and a retention
 * offer discounts the subscription.
 *
 * Each outcome holds for a subscription in either of Stripe's billing modes. Ghost's checkouts
 * create subscriptions in classic billing mode, and subscriptions created at Stripe API version
 * 2025-09-30 or later default to flexible billing mode, which refuses the `coupon` parameter.
 * Stripe's API is the suite's stateful fake, which refuses `coupon` in the same way.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { z } from 'zod';
import type * as Framework from '../../utils/e2e-framework';

// Loaded with `require` rather than `import`, because under Vitest an `import` of a CommonJS
// module gets a separate copy of it. With `require`, the test shares the module instances Ghost
// boots with, so the mock manager's stubs reach Ghost and its `restore` removes them.
const { agentProvider, fixtureManager, mockManager } = require('../../utils/e2e-framework');
const DomainEvents = require('@tryghost/domain-events');
const models = require('../../../core/server/models');
const membersService = require('../../../core/server/services/members');

type Agents = Awaited<ReturnType<typeof Framework.agentProvider.getAgentsForMembers>>;

const BILLING_MODES = ['classic', 'flexible'] as const;

type BillingMode = (typeof BILLING_MODES)[number];

/**
 * A member's subscription as the Admin API shows it: its tier, the offer discounting it, its
 * status, and when its trial ends.
 */
const AdminSubscription = z.object({
  tier: z.object({ id: z.string() }),
  offer: z.object({ id: z.string() }).nullable(),
  status: z.string(),
  trial_end_at: z.string().nullable(),
});

/** A subscription as Stripe holds it: its price, its discount, its status and its trial. */
const StripeSubscription = z.object({
  items: z.object({ data: z.array(z.object({ price: z.object({ id: z.string() }) })) }),
  discount: z.object({ coupon: z.object({ percent_off: z.number() }) }).nullish(),
  metadata: z.record(z.string(), z.unknown()).nullish(),
  status: z.string(),
  trial_end: z.number().nullish(),
});

/** The one price a Checkout session Ghost started asks Stripe to subscribe the buyer to. */
const StartedCheckout = z.object({
  subscription_data: z.object({ items: z.tuple([z.object({ plan: z.string() })]) }),
});

/** A Stripe price, as Stripe holds it. */
const HeldPrice = z.object({ id: z.string() }).loose();

describe('Discounts on a member’s Stripe subscription', function () {
  let adminAgent: Agents['adminAgent'];
  let membersAgent: Agents['membersAgent'];

  beforeAll(async function () {
    ({ adminAgent, membersAgent } = await agentProvider.getAgentsForMembers());
    await fixtureManager.init();
    await adminAgent.loginAsOwner();
  });

  beforeEach(function () {
    mockManager.mockMail();
    mockManager.mockStripe();
  });

  afterEach(function () {
    mockManager.restore();
  });

  /**
   * A paid tier priced at `monthly` cents a month, and the monthly Stripe price Ghost charges for
   * it, as a checkout started through the members API asks for.
   */
  async function tier(monthly: number): Promise<{ id: string; price: object }> {
    const product = await mockManager.stripeMocker.createTier({
      currency: 'usd',
      monthly_price: monthly,
      yearly_price: monthly * 10,
    });
    await DomainEvents.allSettled();
    await membersAgent
      .post('/api/create-stripe-checkout-session/')
      .body({ tierId: product.id, cadence: 'month', metadata: {} })
      .expectStatus(200);
    const [{ plan }] = StartedCheckout.parse(mockManager.stripeMocker.checkoutSessions.at(-1))
      .subscription_data.items;
    const price = HeldPrice.parse(
      mockManager.stripeMocker.prices.find((held: { id: string }) => held.id === plan),
    );
    return { id: product.id, price };
  }

  /** A coupon for 50% off for as long as the subscription lasts, which Stripe holds from now on. */
  function fiftyPercentOff(): object {
    const coupon = {
      id: `co_${crypto.randomBytes(5).toString('hex')}`,
      object: 'coupon',
      name: '50% off',
      amount_off: null,
      currency: null,
      percent_off: 50,
      duration: 'forever',
      duration_in_months: null,
      valid: true,
    };
    mockManager.stripeMocker.coupons.push(coupon);
    return coupon;
  }

  /**
   * A member paying monthly for `onTier` through a Stripe subscription in `mode`, discounted by
   * `coupon` and in a trial until `trialEnd` when given, as Ghost links it when Stripe reports
   * the checkout.
   */
  async function payingMember(
    onTier: { price: object },
    mode: BillingMode,
    { coupon, trialEnd }: { coupon?: object; trialEnd?: number } = {},
  ): Promise<{ id: string; email: string; subscriptionId: string }> {
    const email = `paying-${crypto.randomBytes(4).toString('hex')}@example.com`;
    const { body } = await adminAgent
      .post('members/')
      .body({ members: [{ email }] })
      .expectStatus(201);
    const customer = mockManager.stripeMocker.createCustomer({ email });
    const now = Math.floor(Date.now() / 1000);
    const { id: subscriptionId } = await mockManager.stripeMocker.createSubscription({
      customer,
      price: onTier.price,
      billing_mode: { type: mode },
      discount: coupon ? { object: 'discount', coupon, start: now, end: null } : null,
      status: trialEnd ? 'trialing' : 'active',
      trial_start: trialEnd ? now : null,
      trial_end: trialEnd ?? null,
    });
    await DomainEvents.allSettled();
    return { id: z.string().parse(body.members[0].id), email, subscriptionId };
  }

  /** The member's subscription, as staff see it. */
  async function subscriptionOf(memberId: string) {
    const { body } = await adminAgent.get(`members/${memberId}/`).expectStatus(200);
    return AdminSubscription.parse(body.members[0].subscriptions[0]);
  }

  /** The subscription, as Stripe holds it. */
  function heldByStripe(subscriptionId: string) {
    return StripeSubscription.parse(
      mockManager.stripeMocker.subscriptions.find(
        (subscription: { id: string }) => subscription.id === subscriptionId,
      ),
    );
  }

  /** What Portal sends as the signed-in member: a token for who they are. */
  async function identityOf(email: string): Promise<string> {
    const member = await models.Member.findOne({ email });
    return membersService.api.getMemberIdentityToken(member.get('transient_id'));
  }

  it.each(BILLING_MODES)(
    'a change of plan removes the discount from a subscription in %s billing mode',
    async function (mode) {
      const [from, to] = [await tier(500), await tier(900)];
      const member = await payingMember(from, mode, { coupon: fiftyPercentOff() });
      assert.notEqual((await subscriptionOf(member.id)).offer, null, 'starts with the discount');

      await membersAgent
        .put(`/api/subscriptions/${member.subscriptionId}/`)
        .body({ identity: await identityOf(member.email), tierId: to.id, cadence: 'month' })
        .expectStatus(204);

      // Ghost reads the tier from the price Stripe holds the subscription on after the change.
      const subscription = await subscriptionOf(member.id);
      assert.equal(subscription.tier.id, to.id);
      assert.equal(subscription.offer, null);
      const held = heldByStripe(member.subscriptionId);
      assert.equal(held.discount, null);
      assert.equal(held.metadata?.ghost_remove_discount, undefined, 'clears the marker');
    },
  );

  it.each(BILLING_MODES)(
    'asking for the plan a subscription in %s billing mode is already on changes nothing',
    async function (mode) {
      const on = await tier(500);
      const member = await payingMember(on, mode, {
        coupon: fiftyPercentOff(),
        trialEnd: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60,
      });
      const before = {
        staff: await subscriptionOf(member.id),
        stripe: heldByStripe(member.subscriptionId),
      };
      assert.notEqual(before.staff.offer, null, 'starts with the discount');
      assert.equal(before.staff.status, 'trialing', 'starts in its trial');

      await membersAgent
        .put(`/api/subscriptions/${member.subscriptionId}/`)
        .body({ identity: await identityOf(member.email), tierId: on.id, cadence: 'month' })
        .expectStatus(204);

      assert.deepEqual(
        { staff: await subscriptionOf(member.id), stripe: heldByStripe(member.subscriptionId) },
        before,
      );
    },
  );

  it.each(BILLING_MODES)(
    'a retention offer discounts a subscription in %s billing mode',
    async function (mode) {
      const member = await payingMember(await tier(500), mode);
      const { body } = await adminAgent
        .post('offers/')
        .body({
          offers: [
            {
              name: `Stay ${mode}`,
              code: `stay-${crypto.randomBytes(4).toString('hex')}`,
              display_title: '20% off',
              display_description: 'Stay with us',
              type: 'percent',
              cadence: 'month',
              amount: 20,
              duration: 'once',
              currency: null,
              status: 'active',
              redemption_type: 'retention',
              tier: null,
            },
          ],
        })
        .expectStatus(200);
      const offerId = z.string().parse(body.offers[0].id);

      await membersAgent
        .post(`/api/subscriptions/${member.subscriptionId}/apply-offer`)
        .body({ identity: await identityOf(member.email), offer_id: offerId })
        .expectStatus(204);

      assert.equal((await subscriptionOf(member.id)).offer?.id, offerId);
      assert.equal(heldByStripe(member.subscriptionId).discount?.coupon.percent_off, 20);
    },
  );
});
