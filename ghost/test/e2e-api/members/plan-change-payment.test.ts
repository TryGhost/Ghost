/**
 * A member's change of plan whose payment their bank asks them to authenticate (3D Secure), made
 * through Portal's members API and read back through the Admin API and from Stripe. The change
 * waits on the payment rather than being made unpaid, which left the subscription past due until
 * Stripe canceled it: the members API answers with the payment for Portal to have the member
 * complete, and the plan changes once Stripe reports it paid.
 *
 * Stripe's API is the suite's stateful fake, which asks for authentication on every change of
 * price while `priceChangesRequireAuthentication` is set.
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

/** A member's subscription as the Admin API shows it: its tier and its status. */
const AdminSubscription = z.object({
  tier: z.object({ id: z.string() }),
  status: z.string(),
});

/** A subscription as Stripe holds it: its price, its status and the change waiting on payment. */
const StripeSubscription = z.object({
  items: z.object({ data: z.array(z.object({ price: z.object({ id: z.string() }) })) }),
  status: z.string(),
  pending_update: z.object({}).loose().nullish(),
  latest_invoice: z
    .object({ payment_intent: z.object({ client_secret: z.string() }).loose() })
    .loose()
    .nullish(),
});

/** What the members API answers a change of plan waiting on its payment with. */
const PendingPaymentAnswer = z.object({
  pendingPayment: z.object({
    status: z.string(),
    clientSecret: z.string(),
    publicKey: z.string(),
  }),
});

/** The one price a Checkout session Ghost started asks Stripe to subscribe the buyer to. */
const StartedCheckout = z.object({
  subscription_data: z.object({ items: z.tuple([z.object({ plan: z.string() })]) }),
});

/** A Stripe price, as Stripe holds it. */
const HeldPrice = z.object({ id: z.string() }).loose();

describe('A change of plan whose payment needs authenticating', function () {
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
  async function tier(monthly: number): Promise<{ id: string; price: { id: string } }> {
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

  /** A member paying monthly for `onTier`, as Ghost links them when Stripe reports the checkout. */
  async function payingMember(onTier: {
    price: object;
  }): Promise<{ id: string; email: string; subscriptionId: string }> {
    const email = `paying-${crypto.randomBytes(4).toString('hex')}@example.com`;
    const { body } = await adminAgent
      .post('members/')
      .body({ members: [{ email }] })
      .expectStatus(201);
    const customer = mockManager.stripeMocker.createCustomer({ email });
    const { id: subscriptionId } = await mockManager.stripeMocker.createSubscription({
      customer,
      price: onTier.price,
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

  it('leaves the member on their plan and answers with the payment to authenticate', async function () {
    const [from, to] = [await tier(500), await tier(900)];
    const member = await payingMember(from);
    mockManager.stripeMocker.priceChangesRequireAuthentication = true;

    const { body } = await membersAgent
      .put(`/api/subscriptions/${member.subscriptionId}/`)
      .body({ identity: await identityOf(member.email), tierId: to.id, cadence: 'month' })
      .expectStatus(200);

    const held = heldByStripe(member.subscriptionId);
    const { pendingPayment } = PendingPaymentAnswer.parse(body);
    assert.equal(pendingPayment.status, 'requires_action');
    assert.equal(pendingPayment.clientSecret, held.latest_invoice?.payment_intent.client_secret);
    // The site's publishable key, which Stripe.js confirms the payment with.
    assert.match(pendingPayment.publicKey, /^pk_/);
    assert.ok(held.pending_update, 'Stripe holds the change until it is paid');
    assert.equal(held.status, 'active');
    assert.equal(held.items.data[0].price.id, from.price.id);
    assert.deepEqual(await subscriptionOf(member.id), { tier: { id: from.id }, status: 'active' });
  });

  it('changes the plan once the member has authenticated the payment', async function () {
    const [from, to] = [await tier(500), await tier(900)];
    const member = await payingMember(from);
    mockManager.stripeMocker.priceChangesRequireAuthentication = true;
    await membersAgent
      .put(`/api/subscriptions/${member.subscriptionId}/`)
      .body({ identity: await identityOf(member.email), tierId: to.id, cadence: 'month' })
      .expectStatus(200);

    await mockManager.stripeMocker.completePendingUpdate(member.subscriptionId);

    assert.deepEqual(await subscriptionOf(member.id), { tier: { id: to.id }, status: 'active' });
  });
});
