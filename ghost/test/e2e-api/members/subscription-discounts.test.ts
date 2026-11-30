/**
 * What a member's own changes to their paid subscription do to its discount, made through Portal's
 * members API and read back through the Admin API and from Stripe: a change of plan removes the
 * discount, and a retention offer discounts the subscription.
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

/** A member's subscription as the Admin API shows it: its tier, and the offer discounting it. */
const AdminSubscription = z.object({
  tier: z.object({ id: z.string() }),
  offer: z.object({ id: z.string() }).nullable(),
});

/** A subscription's discount, as Stripe holds it. */
const StripeSubscription = z.object({
  discount: z.object({ coupon: z.object({ percent_off: z.number() }) }).nullish(),
});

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

  /** A paid tier priced at `monthly` cents a month, and its monthly Stripe price. */
  async function tier(monthly: number): Promise<{ id: string; price: object }> {
    const product = await mockManager.stripeMocker.createTier({
      currency: 'usd',
      monthly_price: monthly,
      yearly_price: monthly * 10,
    });
    const price = await mockManager.stripeMocker.getPriceForTier(product.get('slug'), 'month');
    return { id: product.id, price };
  }

  /**
   * A member paying monthly for `onTier` through a Stripe subscription in `mode`, discounted by
   * `coupon` when given, as Ghost links it when Stripe reports the checkout.
   */
  async function payingMember(
    onTier: { price: object },
    mode: BillingMode,
    coupon?: object,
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
      const member = await payingMember(from, mode, coupon);
      assert.notEqual((await subscriptionOf(member.id)).offer, null, 'starts with the discount');

      await membersAgent
        .put(`/api/subscriptions/${member.subscriptionId}/`)
        .body({ identity: await identityOf(member.email), tierId: to.id, cadence: 'month' })
        .expectStatus(204);

      // Ghost reads the tier from the price Stripe holds the subscription on after the change.
      const subscription = await subscriptionOf(member.id);
      assert.equal(subscription.tier.id, to.id);
      assert.equal(subscription.offer, null);
      assert.equal(heldByStripe(member.subscriptionId).discount, null);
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
