/**
 * What a member's change of plan answers when their bank wants them to authenticate the payment
 * for it (SCA), made through Portal's members API: the payment's client secret and the site's
 * publishable key, which Portal confirms the payment with through Stripe.js. A change whose
 * payment needs nothing from the member answers with no content.
 *
 * Stripe's API is the suite's stateful fake, whose subscriptions hold the latest invoice a
 * retrieve returns.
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
const stripeService = require('../../../core/server/services/stripe');

type Agents = Awaited<ReturnType<typeof Framework.agentProvider.getAgentsForMembers>>;

/** The one price a Checkout session Ghost started asks Stripe to subscribe the buyer to. */
const StartedCheckout = z.object({
  subscription_data: z.object({ items: z.tuple([z.object({ plan: z.string() })]) }),
});

/** A Stripe price, as Stripe holds it. */
const HeldPrice = z.object({ id: z.string() }).loose();

describe('Authenticating the payment for a member’s change of plan', function () {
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

  /**
   * A member paying monthly for `onTier` through a Stripe subscription whose latest invoice has
   * `paymentIntent` as its payment.
   */
  async function payingMember(
    onTier: { price: object },
    paymentIntent: { status: string; client_secret: string },
  ): Promise<{ email: string; subscriptionId: string }> {
    const email = `paying-${crypto.randomBytes(4).toString('hex')}@example.com`;
    await adminAgent
      .post('members/')
      .body({ members: [{ email }] })
      .expectStatus(201);
    const customer = mockManager.stripeMocker.createCustomer({ email });
    const { id: subscriptionId } = await mockManager.stripeMocker.createSubscription({
      customer,
      price: onTier.price,
      latest_invoice: { id: 'in_123', payment_intent: { id: 'pi_123', ...paymentIntent } },
    });
    await DomainEvents.allSettled();
    return { email, subscriptionId };
  }

  /** What Portal sends as the signed-in member: a token for who they are. */
  async function identityOf(email: string): Promise<string> {
    const member = await models.Member.findOne({ email });
    return membersService.api.getMemberIdentityToken(member.get('transient_id'));
  }

  it('answers with the payment to authenticate when the bank asks for it', async function () {
    const [from, to] = [await tier(500), await tier(900)];
    const member = await payingMember(from, {
      status: 'requires_action',
      client_secret: 'pi_123_secret_456',
    });

    const { body } = await membersAgent
      .put(`/api/subscriptions/${member.subscriptionId}/`)
      .body({ identity: await identityOf(member.email), tierId: to.id, cadence: 'month' })
      .expectStatus(200);

    assert.deepEqual(body, {
      clientSecret: 'pi_123_secret_456',
      publicKey: stripeService.api.getPublicKey(),
    });
  });

  it('answers with no content when the payment needs nothing from the member', async function () {
    const [from, to] = [await tier(500), await tier(900)];
    const member = await payingMember(from, {
      status: 'succeeded',
      client_secret: 'pi_123_secret_456',
    });

    await membersAgent
      .put(`/api/subscriptions/${member.subscriptionId}/`)
      .body({ identity: await identityOf(member.email), tierId: to.id, cadence: 'month' })
      .expectStatus(204);
  });

  it('answers with no content when the member asks for the plan they are on', async function () {
    const on = await tier(500);
    const member = await payingMember(on, {
      status: 'requires_action',
      client_secret: 'pi_123_secret_456',
    });

    await membersAgent
      .put(`/api/subscriptions/${member.subscriptionId}/`)
      .body({ identity: await identityOf(member.email), tierId: on.id, cadence: 'month' })
      .expectStatus(204);
  });
});
