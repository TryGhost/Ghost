const assert = require('node:assert/strict');
const DomainEvents = require('@tryghost/domain-events');
const sinon = require('sinon');
const {
  agentProvider,
  mockManager,
  fixtureManager,
  configUtils,
  matchers,
  dbUtils,
  resetRateLimits,
} = require('../../utils/e2e-framework');
const { stripeMocker } = require('../../utils/e2e-framework-mock-manager');
const models = require('../../../core/server/models');
const membersService = require('../../../core/server/services/members');
const tiersService = require('../../../core/server/services/tiers').default;
const urlUtils = require('../../../core/shared/url-utils').default;
const { parseCondition } = require('../../../core/server/lib/filters');
const settingsHelpers = require('../../../core/server/services/settings-helpers');
const { signGiftManageKey } = require('../../../core/server/services/gifts/gift-manage-link');
const { anyErrorId } = matchers;

let membersAgent, adminAgent;
let paidProduct;
let giftSequence = 0;

const errorMessages = {
  alreadyRedeemed: 'This gift has already been redeemed.',
  expired: 'This gift has expired.',
  refunded: 'This gift has been refunded.',
  activeSubscription: 'You already have an active subscription.',
  notFound: 'This gift does not exist.',
};

async function getPaidTier() {
  const {
    body: { tiers },
  } = await adminAgent.get('/tiers/?include=monthly_price&yearly_price');

  return tiers.find((tier) => tier.type === 'paid');
}

function getLatestCheckoutSession() {
  return stripeMocker.checkoutSessions[stripeMocker.checkoutSessions.length - 1];
}

function getCheckoutGiftToken(checkoutSession) {
  return new URL(checkoutSession.success_url).searchParams.get('gift_token');
}

function toWebhookMetadata(metadata) {
  const result = {};

  for (const [key, value] of Object.entries(metadata)) {
    result[key] = String(value);
  }

  return result;
}

function addYears(date, years) {
  const nextDate = new Date(date);
  nextDate.setFullYear(nextDate.getFullYear() + years);
  return nextDate;
}

async function createGift(overrides = {}) {
  giftSequence += 1;

  const sequence = giftSequence;
  const now = new Date('2026-04-07T10:00:00.000Z');
  const expiresAt = addYears(now, 10);

  return await models.Gift.add({
    token: `gift-token-${sequence}`,
    buyer_email: `gift-buyer-${sequence}@example.com`,
    buyer_member_id: null,
    redeemer_member_id: null,
    tier_id: paidProduct.id,
    cadence: 'year',
    duration: 1,
    currency: 'usd',
    amount: 5000,
    stripe_checkout_session_id: `cs_gift_${sequence}`,
    stripe_payment_intent_id: `pi_gift_${sequence}`,
    checkout_started_at: now,
    consumes_at: null,
    expires_at: expiresAt,
    status: 'purchased',
    purchased_at: now,
    redeemed_at: null,
    consumed_at: null,
    expired_at: null,
    refunded_at: null,
    ...overrides,
  });
}

async function createCompedMemberAgent() {
  const agent = membersAgent.duplicate();
  const email = `gift-comped-${giftSequence + 1}@example.com`;

  await agent.loginAs(email);

  const member = await models.Member.findOne({ email }, { require: true });

  await models.Member.edit(
    {
      status: 'comped',
      products: [
        {
          id: paidProduct.id,
        },
      ],
    },
    {
      id: member.id,
    },
  );

  return agent;
}

async function expectGiftCheckoutError(bodyOverrides = {}) {
  const paidTier = await getPaidTier();

  await membersAgent
    .post('/api/create-stripe-checkout-session/')
    .body({
      type: 'gift',
      tierId: paidTier.id,
      cadence: 'month',
      customerEmail: 'gift-buyer@example.com',
      metadata: {},
      ...bodyOverrides,
    })
    .expectStatus(400)
    .matchBodySnapshot({
      errors: [{ id: anyErrorId }],
    });
}

describe('Gift Subscriptions', function () {
  beforeAll(async function () {
    const agents = await agentProvider.getAgentsForMembers();

    membersAgent = agents.membersAgent;
    adminAgent = agents.adminAgent;

    await fixtureManager.init('members');
    await adminAgent.loginAsOwner();

    paidProduct = await models.Product.findOne(
      {
        type: 'paid',
      },
      {
        require: true,
        withRelated: ['benefits'],
      },
    );
  });

  beforeEach(function () {
    mockManager.mockStripe();
    mockManager.mockMail();
  });

  afterEach(async function () {
    await configUtils.restore();
    mockManager.restore();
  });

  describe('Purchase a gift', function () {
    it('styles a gift checkout with the publisher design', async function () {
      await adminAgent
        .put('/stripe/checkout/config/')
        .body({
          checkout_config: [
            {
              design: {
                customize: true,
                button_color: '#ff5a1f',
                background_color: '#ffffff',
                border_style: 'pill',
                font_family: 'roboto',
              },
            },
          ],
        })
        .expectStatus(200);

      try {
        const paidTier = await getPaidTier();
        await membersAgent
          .post('/api/create-stripe-checkout-session/')
          .body({
            type: 'gift',
            tierId: paidTier.id,
            cadence: 'month',
            customerEmail: 'gift-styled@example.com',
            metadata: {},
          })
          .expectStatus(200);

        assert.deepEqual(getLatestCheckoutSession().branding_settings, {
          button_color: '#ff5a1f',
          background_color: '#ffffff',
          border_style: 'pill',
          font_family: 'roboto',
        });
      } finally {
        await models.Base.knex('stripe_checkout_config').del();
      }
    });

    it('Can purchase a gift as an anonymous visitor', async function () {
      const paidTier = await getPaidTier();

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          type: 'gift',
          tierId: paidTier.id,
          cadence: 'month',
          customerEmail: 'gift-buyer@example.com',
          metadata: {},
        })
        .expectStatus(200)
        .matchBodySnapshot();

      // Note: StripeMocker's qs.parse decoder converts 'true' to boolean true
      // and numeric strings to numbers, so we check with loose equality where needed
      const checkoutSession = getLatestCheckoutSession();

      assert.ok(checkoutSession, 'Checkout session should be captured');
      assert.deepEqual(Object.keys(checkoutSession.metadata), ['ghost_gift_id', 'ghost_site_uuid']);
      const pendingGift = await models.Gift.findOne(
        { id: checkoutSession.metadata.ghost_gift_id },
        { require: true },
      );
      assert.equal(pendingGift.get('status'), 'payment_pending');
      assert.equal(pendingGift.get('tier_id'), paidTier.id);
      assert.equal(pendingGift.get('cadence'), 'month');
      assert.ok(
        getCheckoutGiftToken(checkoutSession),
        'Should have a gift token in the success URL',
      );

      await stripeMocker.sendWebhook({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: checkoutSession.id,
            mode: 'payment',
            payment_status: 'paid',
            amount_total: paidTier.monthly_price,
            currency: paidTier.currency.toLowerCase(),
            customer: checkoutSession.customer ?? null,
            customer_details: { email: 'gift-buyer@example.com' },
            metadata: toWebhookMetadata(checkoutSession.metadata),
            payment_intent: 'pi_gift_test_123',
          },
        },
      });

      await DomainEvents.allSettled();

      // Verify gift record was persisted in the database
      const gift = await models.Gift.findOne(
        {
          id: checkoutSession.metadata.ghost_gift_id,
        },
        { require: true },
      );

      assert.equal(gift.get('buyer_email'), 'gift-buyer@example.com');
      assert.equal(gift.get('buyer_member_id'), null);
      assert.equal(gift.get('tier_id'), paidTier.id);
      assert.equal(gift.get('cadence'), 'month');
      assert.equal(gift.get('duration'), 1);
      assert.equal(gift.get('amount'), paidTier.monthly_price);
      assert.equal(gift.get('currency'), paidTier.currency.toLowerCase());
      assert.equal(gift.get('status'), 'purchased');
      assert.equal(gift.get('stripe_payment_intent_id'), 'pi_gift_test_123');
      assert.ok(gift.get('purchased_at'), 'Should have purchased_at');
      assert.ok(gift.get('expires_at'), 'Should have expires_at');
      assert.equal(gift.get('redeemer_member_id'), null);
      assert.equal(gift.get('redeemed_at'), null);

      // Verify staff notification email was sent
      mockManager.assert.sentEmail({
        subject: /gift subscription/i,
        to: 'jbloggs@example.com',
      });

      // Verify buyer confirmation email was sent
      mockManager.assert.sentEmail({
        to: 'gift-buyer@example.com',
      });
    });

    it('waits for delayed payment success before completing a gift', async function () {
      const paidTier = await getPaidTier();

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          type: 'gift',
          tierId: paidTier.id,
          cadence: 'month',
          customerEmail: 'delayed-gift-buyer@example.com',
          metadata: {},
        })
        .expectStatus(200);

      const checkoutSession = getLatestCheckoutSession();
      const baseSession = {
        id: checkoutSession.id,
        mode: 'payment',
        amount_total: paidTier.monthly_price,
        currency: paidTier.currency.toLowerCase(),
        customer: checkoutSession.customer ?? null,
        customer_details: { email: 'delayed-gift-buyer@example.com' },
        metadata: toWebhookMetadata(checkoutSession.metadata),
      };

      await stripeMocker.sendWebhook({
        type: 'checkout.session.completed',
        data: { object: { ...baseSession, payment_status: 'unpaid', payment_intent: null } },
      });
      await DomainEvents.allSettled();

      const gift = await models.Gift.findOne(
        { id: checkoutSession.metadata.ghost_gift_id },
        { require: true },
      );
      assert.equal(gift.get('status'), 'payment_pending');

      await stripeMocker.sendWebhook({
        type: 'checkout.session.async_payment_succeeded',
        data: {
          object: { ...baseSession, payment_status: 'paid', payment_intent: 'pi_delayed_gift' },
        },
      });
      await DomainEvents.allSettled();
      await gift.refresh();

      assert.equal(gift.get('status'), 'purchased');
      assert.equal(gift.get('stripe_payment_intent_id'), 'pi_delayed_gift');
    });

    it('leaves a gift unpurchased when delayed payment fails', async function () {
      const paidTier = await getPaidTier();

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          type: 'gift',
          tierId: paidTier.id,
          cadence: 'month',
          customerEmail: 'failed-gift-buyer@example.com',
          metadata: {},
        })
        .expectStatus(200);

      const checkoutSession = getLatestCheckoutSession();
      const session = {
        id: checkoutSession.id,
        mode: 'payment',
        payment_status: 'unpaid',
        amount_total: paidTier.monthly_price,
        currency: paidTier.currency.toLowerCase(),
        customer: checkoutSession.customer ?? null,
        customer_details: { email: 'failed-gift-buyer@example.com' },
        metadata: toWebhookMetadata(checkoutSession.metadata),
        payment_intent: 'pi_failed_gift',
      };

      await stripeMocker.sendWebhook({
        type: 'checkout.session.completed',
        data: { object: session },
      });
      await stripeMocker.sendWebhook({
        type: 'checkout.session.async_payment_failed',
        data: { object: session },
      });
      await DomainEvents.allSettled();

      const gift = await models.Gift.findOne(
        { id: checkoutSession.metadata.ghost_gift_id },
        { require: true },
      );
      assert.equal(gift.get('status'), 'payment_pending');
      assert.equal(gift.get('purchased_at'), null);
    });

    it('uses the persisted buyer email when the paid gift webhook has no customer details', async function () {
      const paidTier = await getPaidTier();
      const buyerEmail = 'persisted-buyer@example.com';

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          type: 'gift',
          tierId: paidTier.id,
          duration: 1,
          customerEmail: buyerEmail,
          metadata: {},
        })
        .expectStatus(200);

      const checkoutSession = getLatestCheckoutSession();

      await stripeMocker.sendWebhook({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: checkoutSession.id,
            mode: 'payment',
            amount_total: paidTier.monthly_price,
            currency: paidTier.currency.toLowerCase(),
            customer: checkoutSession.customer ?? null,
            payment_status: 'paid',
            metadata: toWebhookMetadata(checkoutSession.metadata),
            payment_intent: 'pi_gift_no_email',
          },
        },
      });
      await DomainEvents.allSettled();

      const gift = await models.Gift.findOne(
        { id: checkoutSession.metadata.ghost_gift_id },
        { require: true },
      );
      assert.equal(gift.get('status'), 'purchased');
      assert.equal(gift.get('buyer_email'), buyerEmail);
      mockManager.assert.sentEmail({ to: 'jbloggs@example.com' });
      mockManager.assert.sentEmail({ to: buyerEmail });
    });

    it('Can purchase a gift as an authenticated member', async function () {
      const paidTier = await getPaidTier();
      const email = 'gift-member-buyer@example.com';

      const member = await membersService.api.members.create({ email, name: 'Gift Buyer' });
      const token = await membersService.api.getMemberIdentityToken(member.get('transient_id'));

      await DomainEvents.allSettled();

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          type: 'gift',
          tierId: paidTier.id,
          cadence: 'year',
          identity: token,
          metadata: {},
        })
        .expectStatus(200)
        .matchBodySnapshot();

      const checkoutSession = getLatestCheckoutSession();

      assert.ok(checkoutSession, 'Checkout session should be captured');
      const pendingGift = await models.Gift.findOne(
        { id: checkoutSession.metadata.ghost_gift_id },
        { require: true },
      );
      assert.equal(pendingGift.get('cadence'), 'year');

      await stripeMocker.sendWebhook({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: checkoutSession.id,
            mode: 'payment',
            payment_status: 'paid',
            amount_total: paidTier.yearly_price,
            currency: paidTier.currency.toLowerCase(),
            customer: checkoutSession.customer ?? null,
            customer_details: { email },
            metadata: toWebhookMetadata(checkoutSession.metadata),
            payment_intent: 'pi_gift_member_test_456',
          },
        },
      });

      await DomainEvents.allSettled();

      // Verify gift record has buyer_member_id populated
      const gift = await models.Gift.findOne(
        {
          id: checkoutSession.metadata.ghost_gift_id,
        },
        { require: true },
      );

      assert.equal(gift.get('buyer_email'), email);
      assert.equal(gift.get('buyer_member_id'), member.id);
      assert.equal(gift.get('cadence'), 'year');
      assert.equal(gift.get('amount'), paidTier.yearly_price);
      assert.equal(gift.get('status'), 'purchased');
    });

    it('traces a customized 3-month gift from checkout through redemption and member access', async function () {
      const paidTier = await getPaidTier();
      const buyerEmail = `gift-multi-month-buyer-${giftSequence + 1}@example.com`;
      const redeemerEmail = `gift-multi-month-redeemer-${giftSequence + 1}@example.com`;
      const expectedAmount = paidTier.monthly_price * 3;

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          type: 'gift',
          tierId: paidTier.id,
          duration: 3,
          customerEmail: buyerEmail,
          metadata: {},
        })
        .expectStatus(200);

      const checkoutSession = getLatestCheckoutSession();

      const pendingGift = await models.Gift.findOne(
        { id: checkoutSession.metadata.ghost_gift_id },
        { require: true },
      );
      assert.equal(pendingGift.get('cadence'), 'month');
      assert.equal(pendingGift.get('duration'), 3);
      assert.equal(pendingGift.get('tier_id'), paidTier.id);
      assert.ok(checkoutSession.success_url.includes('gift_duration=3'));

      await stripeMocker.sendWebhook({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: checkoutSession.id,
            mode: 'payment',
            payment_status: 'paid',
            amount_total: expectedAmount,
            currency: paidTier.currency.toLowerCase(),
            customer: checkoutSession.customer ?? null,
            customer_details: { email: buyerEmail },
            metadata: toWebhookMetadata(checkoutSession.metadata),
            payment_intent: `pi_gift_multi_month_${giftSequence + 1}`,
          },
        },
      });

      await DomainEvents.allSettled();

      const gift = await models.Gift.findOne(
        {
          id: checkoutSession.metadata.ghost_gift_id,
        },
        { require: true },
      );

      assert.equal(gift.get('cadence'), 'month');
      assert.equal(gift.get('duration'), 3);
      assert.equal(gift.get('amount'), expectedAmount);

      const { body: redeemableBody } = await membersAgent
        .get(`/api/gifts/${gift.get('token')}/redeem/`)
        .expectStatus(200);

      assert.equal(redeemableBody.gifts[0].duration, 3);
      assert.equal(redeemableBody.gifts[0].amount, expectedAmount);

      const redeemerAgent = membersAgent.duplicate();
      await redeemerAgent.loginAs(redeemerEmail);

      const { body: redeemedBody } = await redeemerAgent
        .post(`/api/gifts/${gift.get('token')}/redeem/`)
        .body({})
        .expectStatus(200);

      await DomainEvents.allSettled();
      await gift.refresh();

      const redeemer = await models.Member.findOne(
        { email: redeemerEmail },
        {
          require: true,
          withRelated: ['products'],
        },
      );
      const expectedConsumption = new Date(gift.get('redeemed_at'));
      expectedConsumption.setMonth(expectedConsumption.getMonth() + 3);

      assert.equal(redeemedBody.gifts[0].duration, 3);
      assert.equal(redeemer.get('status'), 'gift');
      assert.equal(redeemer.related('products').models[0].id, paidTier.id);
      assert.equal(gift.get('consumes_at').toISOString(), expectedConsumption.toISOString());

      mockManager.assert.sentEmail({
        subject: /gift subscription purchased/i,
        to: 'jbloggs@example.com',
      });
      mockManager.assert.sentEmail({
        subject: /your gift is ready/i,
        to: buyerEmail,
      });
      mockManager.assert.sentEmail({
        subject: /gift subscription redeemed/i,
        to: 'jbloggs@example.com',
      });
      mockManager.assert.sentEmailCount(3);
    });

    it('rejects unsupported, malformed, conflicting and non-paid customized gift offers', async function () {
      for (const request of [
        { duration: 2 },
        { duration: '3' },
        { duration: 3, cadence: 'year' },
      ]) {
        await expectGiftCheckoutError(request);
      }

      const freeTier = await models.Product.findOne({ type: 'free' }, { require: true });
      await expectGiftCheckoutError({
        tierId: freeTier.id,
        duration: 3,
      });
    });

    it('allows gift checkout for tiers and durations hidden from Portal', async function () {
      mockManager.mockSetting('portal_plans', ['free']);
      const paidTier = await getPaidTier();
      await models.Product.edit({ visibility: 'none' }, { id: paidTier.id });

      try {
        for (const duration of [3, 12]) {
          await membersAgent
            .post('/api/create-stripe-checkout-session/')
            .body({
              type: 'gift',
              tierId: paidTier.id,
              duration,
              customerEmail: 'hidden-tier-gift-buyer@example.com',
              metadata: {},
            })
            .expectStatus(200);

          const pendingGift = await models.Gift.findOne(
            { id: getLatestCheckoutSession().metadata.ghost_gift_id },
            { require: true },
          );
          assert.equal(pendingGift.get('tier_id'), paidTier.id);
        }
      } finally {
        await models.Product.edit({ visibility: 'public' }, { id: paidTier.id });
      }
    });

    it('keeps legacy cadence-only gift checkout compatible', async function () {
      const paidTier = await getPaidTier();

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          type: 'gift',
          tierId: paidTier.id,
          cadence: 'year',
          customerEmail: 'legacy-gift-buyer@example.com',
          metadata: {},
        })
        .expectStatus(200);

      const checkoutSession = getLatestCheckoutSession();
      const pendingGift = await models.Gift.findOne(
        { id: checkoutSession.metadata.ghost_gift_id },
        { require: true },
      );
      assert.equal(pendingGift.get('cadence'), 'year');
      assert.equal(pendingGift.get('duration'), 1);
    });

    it('Includes gift token in the purchase success URL', async function () {
      const paidTier = await getPaidTier();

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          type: 'gift',
          tierId: paidTier.id,
          cadence: 'month',
          customerEmail: 'gift-token-buyer@example.com',
          metadata: {},
        })
        .expectStatus(200);

      const checkoutSession = getLatestCheckoutSession();
      const successUrl = checkoutSession.success_url;

      assert.ok(successUrl, 'Should have a success URL');
      assert.ok(
        successUrl.includes('stripe=gift-purchase-success'),
        'Success URL should contain stripe=gift-purchase-success',
      );
      assert.ok(
        successUrl.includes(`gift_token=${getCheckoutGiftToken(checkoutSession)}`),
        'Success URL should contain the gift token',
      );
    });

    it('Handles Stripe webhook idempotency for gift purchases', async function () {
      const paidTier = await getPaidTier();

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          type: 'gift',
          tierId: paidTier.id,
          cadence: 'month',
          customerEmail: 'idempotent-buyer@example.com',
          metadata: {},
        })
        .expectStatus(200);

      const checkoutSession = getLatestCheckoutSession();

      const webhookData = {
        type: 'checkout.session.completed',
        data: {
          object: {
            id: checkoutSession.id,
            mode: 'payment',
            payment_status: 'paid',
            amount_total: paidTier.monthly_price,
            currency: paidTier.currency.toLowerCase(),
            customer: checkoutSession.customer ?? null,
            customer_details: { email: 'idempotent-buyer@example.com' },
            metadata: toWebhookMetadata(checkoutSession.metadata),
            payment_intent: 'pi_idempotent_test',
          },
        },
      };

      // Send the webhook twice
      await stripeMocker.sendWebhook(webhookData);
      await DomainEvents.allSettled();
      await stripeMocker.sendWebhook(webhookData);
      await DomainEvents.allSettled();

      // Verify only one gift record exists for this checkout session
      const gifts = await models.Gift.findAll({
        filter: parseCondition(`id:'${checkoutSession.metadata.ghost_gift_id}'`),
      });

      assert.equal(gifts.length, 1, 'Should have exactly one gift record');
    });

    it('Rejects purchase with an offer', async function () {
      await expectGiftCheckoutError({
        offerId: 'some-offer-id',
      });
    });

    it.each([
      ['an unknown id', '0123456789abcdef01234567'],
      ['a malformed id', 'free'],
    ])(
      'refuses a gift of a tier named by %s, as no such tier exists',
      async function (_name, tierId) {
        const giftsBefore = (await models.Gift.findAll()).length;

        const { body } = await membersAgent
          .post('/api/create-stripe-checkout-session/')
          .body({
            type: 'gift',
            tierId,
            cadence: 'month',
            customerEmail: 'gift-unknown-tier@example.com',
            metadata: {},
          })
          .expectStatus(400);

        assert.equal(body.errors[0].message, 'This tier does not exist.');
        assert.deepEqual(stripeMocker.checkoutSessions, []);
        assert.equal((await models.Gift.findAll()).length, giftsBefore);
      },
    );
  });

  describe('Refund a gift', function () {
    it('Marks a multi-month gift as refunded when Stripe charge.refunded webhook is received', async function () {
      const paidTier = await getPaidTier();
      const expectedAmount = paidTier.monthly_price * 3;

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          type: 'gift',
          tierId: paidTier.id,
          duration: 3,
          customerEmail: 'refund-buyer@example.com',
          metadata: {},
        })
        .expectStatus(200);

      const checkoutSession = getLatestCheckoutSession();
      const paymentIntentId = 'pi_refund_test_789';

      // Complete the gift purchase via webhook
      await stripeMocker.sendWebhook({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: checkoutSession.id,
            mode: 'payment',
            payment_status: 'paid',
            amount_total: expectedAmount,
            currency: paidTier.currency.toLowerCase(),
            customer: checkoutSession.customer ?? null,
            customer_details: { email: 'refund-buyer@example.com' },
            metadata: toWebhookMetadata(checkoutSession.metadata),
            payment_intent: paymentIntentId,
          },
        },
      });

      await DomainEvents.allSettled();

      // Verify the gift was created
      const gift = await models.Gift.findOne(
        {
          id: checkoutSession.metadata.ghost_gift_id,
        },
        { require: true },
      );

      assert.equal(gift.get('status'), 'purchased');
      assert.equal(gift.get('duration'), 3);
      assert.equal(gift.get('amount'), expectedAmount);

      // Send charge.refunded webhook
      await stripeMocker.sendWebhook({
        type: 'charge.refunded',
        data: {
          object: {
            id: 'ch_refund_test',
            payment_intent: paymentIntentId,
            invoice: null,
            refunded: true,
          },
        },
      });

      await DomainEvents.allSettled();

      // Verify the gift is now refunded
      const refundedGift = await models.Gift.findOne(
        {
          id: checkoutSession.metadata.ghost_gift_id,
        },
        { require: true },
      );

      assert.equal(refundedGift.get('status'), 'refunded');
      assert.ok(refundedGift.get('refunded_at'));
    });

    it('Ignores Stripe charge.refunded webhook for non-gift charges', async function () {
      const paidTier = await getPaidTier();

      // Seed a gift to verify it is not affected
      const gift = await models.Gift.add({
        token: 'gift-ignore-non-gift',
        buyer_email: 'ignore-test@example.com',
        tier_id: paidTier.id,
        cadence: 'month',
        duration: 1,
        currency: 'usd',
        amount: 500,
        stripe_checkout_session_id: 'cs_ignore_non_gift',
        stripe_payment_intent_id: 'pi_ignore_non_gift',
        checkout_started_at: new Date(),
        expires_at: addYears(new Date(), 10),
        status: 'purchased',
        purchased_at: new Date(),
      });

      await stripeMocker.sendWebhook({
        type: 'charge.refunded',
        data: {
          object: {
            id: 'ch_non_gift',
            payment_intent: 'pi_non_gift_charge',
            invoice: null,
            refunded: true,
          },
        },
      });

      await DomainEvents.allSettled();

      const unchanged = await models.Gift.findOne({ token: gift.get('token') }, { require: true });

      assert.equal(unchanged.get('status'), 'purchased');
      assert.equal(unchanged.get('refunded_at'), null);
    });

    it('Ignores Stripe charge.refunded webhook for subscription charges', async function () {
      const paidTier = await getPaidTier();

      // Seed a gift to verify it is not affected
      const gift = await models.Gift.add({
        token: 'gift-ignore-sub',
        buyer_email: 'ignore-sub-test@example.com',
        tier_id: paidTier.id,
        cadence: 'month',
        duration: 1,
        currency: 'usd',
        amount: 500,
        stripe_checkout_session_id: 'cs_ignore_sub',
        stripe_payment_intent_id: 'pi_ignore_sub',
        checkout_started_at: new Date(),
        expires_at: addYears(new Date(), 10),
        status: 'purchased',
        purchased_at: new Date(),
      });

      await stripeMocker.sendWebhook({
        type: 'charge.refunded',
        data: {
          object: {
            id: 'ch_sub_refund',
            payment_intent: 'pi_sub_charge',
            invoice: 'in_123',
            refunded: true,
          },
        },
      });

      await DomainEvents.allSettled();

      const unchanged = await models.Gift.findOne({ token: gift.get('token') }, { require: true });

      assert.equal(unchanged.get('status'), 'purchased');
      assert.equal(unchanged.get('refunded_at'), null);
    });
  });

  describe('Check if a gift is redeemable', function () {
    it('returns gift details for an anonymous visitor when the token is redeemable', async function () {
      const gift = await createGift({
        buyer_name: 'Jamie',
        recipient_name: 'Taylor',
        personal_message: 'Enjoy!',
      });
      await models.GiftDelivery.add({
        gift_id: gift.id,
        recipient_email: 'taylor@example.com',
        status: 'failed',
        outcome: 'permanent_failed',
      });

      const { body } = await membersAgent
        .get(`/api/gifts/${gift.get('token')}/redeem/`)
        .expectStatus(200);

      assert.equal(body.gifts.length, 1);
      assert.equal(body.gifts[0].token, gift.get('token'));
      assert.equal(body.gifts[0].cadence, 'year');
      assert.equal(body.gifts[0].duration, 1);
      assert.equal(body.gifts[0].currency, 'usd');
      assert.equal(body.gifts[0].amount, 5000);
      assert.equal(body.gifts[0].buyer_name, 'Jamie');
      assert.equal(body.gifts[0].recipient_name, 'Taylor');
      assert.equal(body.gifts[0].recipient_email, 'taylor@example.com');
      assert.equal(body.gifts[0].message, 'Enjoy!');
      assert.equal(body.gifts[0].expires_at, new Date(gift.get('expires_at')).toISOString());
      assert.deepEqual(body.gifts[0].tier, {
        id: paidProduct.id,
        name: paidProduct.get('name'),
        description: paidProduct.get('description'),
        benefits: paidProduct
          .related('benefits')
          .toJSON()
          .map((item) => item.name),
      });
      assert.equal(body.gifts[0].buyer_email, undefined);
      assert.equal(body.gifts[0].delivery_status, undefined);
      assert.equal(body.gifts[0].redeemed_at, undefined);
      assert.equal(body.gifts[0].status, undefined);
      assert.equal(body.gifts[0].consumes_at, null);
    });

    it('returns gift details for a logged-in free member when the token is redeemable', async function () {
      const agent = membersAgent.duplicate();
      const gift = await createGift();

      await agent.loginAs(`gift-free-${giftSequence + 1}@example.com`);

      const { body } = await agent.get(`/api/gifts/${gift.get('token')}/redeem/`).expectStatus(200);

      assert.equal(body.gifts[0].token, gift.get('token'));
      assert.equal(body.gifts[0].recipient_email, null);
    });

    it('returns 404 when the gift token does not exist', async function () {
      const { body } = await membersAgent
        .get('/api/gifts/nonexistent-token/redeem/')
        .expectStatus(404);

      assert.equal(body.errors[0].message, errorMessages.notFound);
    });

    it('returns 400 when the logged-in member already has a paid subscription', async function () {
      const agent = membersAgent.duplicate();
      const gift = await createGift();

      await agent.loginAs('paid@test.com');

      const { body } = await agent.get(`/api/gifts/${gift.get('token')}/redeem/`).expectStatus(400);

      assert.equal(body.errors[0].message, errorMessages.activeSubscription);
    });

    it('returns 400 when the logged-in member already has a comped subscription', async function () {
      const agent = await createCompedMemberAgent();
      const gift = await createGift();

      const { body } = await agent.get(`/api/gifts/${gift.get('token')}/redeem/`).expectStatus(400);

      assert.equal(body.errors[0].message, errorMessages.activeSubscription);
    });

    it('returns 400 when the gift is already redeemed', async function () {
      const gift = await createGift({
        status: 'redeemed',
        redeemed_at: new Date('2026-04-08T10:00:00.000Z'),
        redeemer_member_id: null,
      });

      const { body } = await membersAgent
        .get(`/api/gifts/${gift.get('token')}/redeem/`)
        .expectStatus(400);

      assert.equal(body.errors[0].message, errorMessages.alreadyRedeemed);
    });

    it('returns 400 when the gift is expired', async function () {
      const gift = await createGift({
        status: 'expired',
        expired_at: new Date('2026-04-08T10:00:00.000Z'),
        expires_at: new Date('2026-04-08T10:00:00.000Z'),
      });

      const { body } = await membersAgent
        .get(`/api/gifts/${gift.get('token')}/redeem/`)
        .expectStatus(400);

      assert.equal(body.errors[0].message, errorMessages.expired);
    });

    it('returns 400 when the gift is refunded', async function () {
      const gift = await createGift({
        status: 'refunded',
        refunded_at: new Date('2026-04-08T10:00:00.000Z'),
      });

      const { body } = await membersAgent
        .get(`/api/gifts/${gift.get('token')}/redeem/`)
        .expectStatus(400);

      assert.equal(body.errors[0].message, errorMessages.refunded);
    });
  });

  describe('Change delivery details', function () {
    async function createSentGift() {
      const gift = await createGift();
      const delivery = await models.GiftDelivery.add({
        gift_id: gift.id,
        recipient_email: 'recipient@example.com',
        status: 'sent',
        email_sent_at: new Date('2026-04-07T10:00:00.000Z'),
      });

      return { gift, delivery };
    }

    async function assertAddressKept(delivery) {
      const reloaded = await models.GiftDelivery.findOne({ id: delivery.id }, { require: true });

      assert.equal(reloaded.get('recipient_email'), 'recipient@example.com');
    }

    it('returns the gift for its own key', async function () {
      const { gift } = await createSentGift();
      const key = signGiftManageKey(gift.id, settingsHelpers.getMembersValidationKey());

      const { body } = await membersAgent
        .get(`/api/gifts/manage/${gift.id}/${key}/`)
        .expectStatus(200);

      assert.equal(body.gifts.length, 1);
      assert.equal(body.gifts[0].id, gift.id);
      assert.equal(body.gifts[0].state, 'sent');
      assert.equal(body.gifts[0].recipient_email, 'recipient@example.com');
    });

    it('returns only the state and status of a finished gift, and no details of it', async function () {
      const gift = await createGift({
        status: 'redeemed',
        redeemed_at: new Date('2026-04-08T10:00:00.000Z'),
        buyer_name: 'Bianca Buyer',
        recipient_name: 'Rafael Recipient',
      });
      await models.GiftDelivery.add({
        gift_id: gift.id,
        recipient_email: 'rafael@example.com',
        status: 'sent',
        email_sent_at: new Date('2026-04-07T10:00:00.000Z'),
      });
      const key = signGiftManageKey(gift.id, settingsHelpers.getMembersValidationKey());
      const url = `/api/gifts/manage/${gift.id}/${key}/`;
      const assertNoDetails = (text) => {
        for (const detail of ['rafael@example.com', 'Rafael', 'Bianca', gift.get('token')]) {
          assert.ok(!text.includes(detail), `${detail} in ${text}`);
        }
      };

      const read = await membersAgent.get(url).expectStatus(200);
      assert.deepEqual(read.body, { gifts: [{ state: 'closed', status: 'redeemed' }] });
      assertNoDetails(read.text);

      const save = await membersAgent
        .put(url)
        .body({ gifts: [{ recipient_email: 'new@example.com' }] })
        .expectStatus(400);
      assert.equal(save.body.errors[0].code, 'GIFT_NOT_CHANGEABLE');
      assertNoDetails(save.text);
    });

    // Portal tells a wrong link from a failed request by this code.
    const wrongLinks = [
      {
        name: "another gift's key",
        getLink: async () => ({ id: (await createGift()).id, signedId: (await createGift()).id }),
      },
      {
        name: 'a gift that does not exist',
        getLink: async () => ({ id: 'ffffffffffffffffffffffff' }),
      },
      {
        name: 'a gift that was never paid for',
        getLink: async () => ({
          id: (await createGift({ status: 'payment_pending', purchased_at: null })).id,
        }),
      },
      { name: 'a malformed id', getLink: async () => ({ id: 'not-an-id', signedId: 'other' }) },
    ];

    for (const { name, getLink } of wrongLinks) {
      it(`returns 404 with a code for ${name}`, async function () {
        const { id, signedId = id } = await getLink();
        const key = signGiftManageKey(signedId, settingsHelpers.getMembersValidationKey());

        const { body } = await membersAgent
          .get(`/api/gifts/manage/${id}/${key}/`)
          .expectStatus(404);

        assert.equal(body.errors[0].code, 'GIFT_NOT_FOUND');
        assert.equal(body.errors[0].message, 'Gift not found.');
      });
    }

    it('returns 400 with a code when the gift has already been sent', async function () {
      const { gift, delivery } = await createSentGift();
      const key = signGiftManageKey(gift.id, settingsHelpers.getMembersValidationKey());

      const { body } = await membersAgent
        .put(`/api/gifts/manage/${gift.id}/${key}/`)
        .body({ gifts: [{ recipient_email: 'new@example.com' }] })
        .expectStatus(400);

      assert.equal(body.errors[0].code, 'GIFT_NOT_CHANGEABLE');
      assert.equal(body.errors[0].message, 'This gift can no longer be changed.');
      await assertAddressKept(delivery);
    });

    it('sends the gift now when today is picked, and tells the buyer where it went', async function () {
      const day = 24 * 60 * 60 * 1000;
      const gift = await createGift({
        buyer_name: 'Gift Buyer',
        purchased_at: new Date(Date.now() - day),
      });
      await models.GiftDelivery.add({
        gift_id: gift.id,
        recipient_email: 'mistyped@example.com',
        status: 'pending',
        scheduled_at: new Date(Date.now() + 5 * day),
      });
      const key = signGiftManageKey(gift.id, settingsHelpers.getMembersValidationKey());
      const url = `/api/gifts/manage/${gift.id}/${key}/`;
      const { body: before } = await membersAgent.get(url).expectStatus(200);
      assert.equal(before.gifts[0].state, 'scheduled');

      const { body: rejected } = await membersAgent
        .put(url)
        .body({ gifts: [{ delivery_date: before.gifts[0].today }] })
        .expectStatus(422);
      assert.equal(rejected.errors[0].code, 'GIFT_DELIVERY_DAY_CHANGED');
      assert.equal(rejected.errors[0].property, 'delivery_date');
      mockManager.assert.sentEmailCount(0);

      await membersAgent
        .put(url)
        .body({
          gifts: [
            {
              recipient_email: 'corrected@example.com',
              delivery_date: before.gifts[0].today,
              send_now: true,
            },
          ],
        })
        .expectStatus(200);
      await DomainEvents.allSettled();

      mockManager.assert.sentEmail({
        subject: 'Gift Buyer sent you a gift',
        to: 'corrected@example.com',
      });
      mockManager.assert.sentEmail({
        subject: 'Your gift has been sent',
        to: gift.get('buyer_email'),
        text: /corrected@example\.com/,
      });
      mockManager.assert.sentEmailCount(2);

      const { body: after } = await membersAgent.get(url).expectStatus(200);
      assert.equal(after.gifts[0].state, 'sent');
    });

    it('returns 404 when the key is wrong', async function () {
      const { gift, delivery } = await createSentGift();
      const otherGiftKey = signGiftManageKey(
        'another-gift',
        settingsHelpers.getMembersValidationKey(),
      );

      const { body } = await membersAgent
        .put(`/api/gifts/manage/${gift.id}/${otherGiftKey}/`)
        .body({ gifts: [{ recipient_email: 'new@example.com' }] })
        .expectStatus(404);

      assert.equal(body.errors[0].code, 'GIFT_NOT_FOUND');
      await assertAddressKept(delivery);
    });
  });

  describe('Redeem a gift', function () {
    describe('Logged-in member (immediate gift redemption)', function () {
      it('redeems a gift for a logged-in free member', async function () {
        const agent = membersAgent.duplicate();
        const email = `gift-post-free-${giftSequence + 1}@example.com`;
        const gift = await createGift();
        await models.GiftDelivery.add({
          gift_id: gift.id,
          recipient_email: 'recipient@example.com',
          status: 'pending',
        });

        await agent.loginAs(email);

        const { body } = await agent
          .post(`/api/gifts/${gift.get('token')}/redeem/`)
          .body({})
          .expectStatus(200);

        await DomainEvents.allSettled();

        await gift.refresh();

        const member = await models.Member.findOne({ email }, { require: true });

        assert.equal(body.gifts[0].token, gift.get('token'));
        assert.equal(body.gifts[0].recipient_email, 'recipient@example.com');
        assert.equal(body.gifts[0].status, undefined);
        assert.ok(body.gifts[0].consumes_at);
        assert.equal(member.get('status'), 'gift');
        assert.equal(gift.get('status'), 'redeemed');
        assert.equal(gift.get('redeemer_member_id'), member.id);
        assert.ok(gift.get('redeemed_at'));
        assert.ok(gift.get('consumes_at'));

        // Verify staff notification email was sent
        mockManager.assert.sentEmail({
          subject: /gift subscription redeemed/i,
          to: 'jbloggs@example.com',
        });
      });

      it('returns 401 when redeeming a gift without being logged in', async function () {
        const gift = await createGift();

        const { body } = await membersAgent
          .post(`/api/gifts/${gift.get('token')}/redeem/`)
          .body({})
          .expectStatus(401);

        assert.equal(body.errors[0].type, 'UnauthorizedError');
      });

      it('returns 400 when redeeming a gift for a paid member', async function () {
        const agent = membersAgent.duplicate();
        const gift = await createGift();

        await agent.loginAs('paid@test.com');

        const { body } = await agent
          .post(`/api/gifts/${gift.get('token')}/redeem/`)
          .body({})
          .expectStatus(400);

        assert.equal(body.errors[0].message, errorMessages.activeSubscription);
      });

      it('returns 400 when redeeming a gift a second time', async function () {
        const firstAgent = membersAgent.duplicate();
        const secondAgent = membersAgent.duplicate();
        const firstEmail = `gift-post-first-${giftSequence + 1}@example.com`;
        const secondEmail = `gift-post-second-${giftSequence + 2}@example.com`;
        const gift = await createGift();

        await firstAgent.loginAs(firstEmail);
        await firstAgent
          .post(`/api/gifts/${gift.get('token')}/redeem/`)
          .body({})
          .expectStatus(200);

        await secondAgent.loginAs(secondEmail);

        const { body } = await secondAgent
          .post(`/api/gifts/${gift.get('token')}/redeem/`)
          .body({})
          .expectStatus(400);

        assert.equal(body.errors[0].message, errorMessages.alreadyRedeemed);
      });

      describe('as recorded for dashboards', function () {
        let metrics;
        const redemptions = () =>
          metrics.tracked('members.gift.redeem').map(({ event, error, labels }) => ({
            outcome: event.outcome,
            ...(error ? { error: error.type } : {}),
            ...labels,
          }));

        async function redeem(gift, email, status) {
          const agent = membersAgent.duplicate();
          await agent.loginAs(email);
          metrics = mockManager.mockMetrics();
          await agent
            .post(`/api/gifts/${gift.get('token')}/redeem/`)
            .body({})
            .expectStatus(status);
        }

        it('records a gift redeemed', async function () {
          await redeem(await createGift(), `gift-span-${giftSequence + 1}@example.com`, 200);

          assert.deepEqual(redemptions(), [
            { outcome: 'success', member: 'existing', result: 'handled' },
          ]);
        });

        it('records a gift already redeemed as refused', async function () {
          const gift = await createGift({
            status: 'redeemed',
            redeemed_at: new Date('2026-04-08T10:00:00.000Z'),
          });

          await redeem(gift, `gift-span-${giftSequence + 1}@example.com`, 400);

          assert.deepEqual(redemptions(), [
            {
              outcome: 'success',
              member: 'existing',
              result: 'refused',
              reason: 'gift_redeemed',
              owner: 'buyer',
            },
          ]);
        });

        it('records a gift for a member who already pays as refused', async function () {
          await redeem(await createGift(), 'paid@test.com', 400);

          assert.deepEqual(redemptions(), [
            {
              outcome: 'success',
              member: 'existing',
              result: 'refused',
              reason: 'member_already_paid',
              owner: 'buyer',
            },
          ]);
        });

        it('records a redemption that failed', async function () {
          const giftsService = require('../../../core/server/services/gifts');
          sinon
            .stub(giftsService.deliveryService, 'cancelPendingForGift')
            .rejects(new Error('The database went away.'));

          await redeem(await createGift(), `gift-span-${giftSequence + 1}@example.com`, 500);

          assert.deepEqual(redemptions(), [
            { outcome: 'failure', error: 'Error', member: 'existing' },
          ]);
        });
      });

      it('only redeems a gift once when two members redeem concurrently', async function () {
        const firstAgent = membersAgent.duplicate();
        const secondAgent = membersAgent.duplicate();
        const firstEmail = `gift-concurrent-first-${giftSequence + 1}@example.com`;
        const secondEmail = `gift-concurrent-second-${giftSequence + 2}@example.com`;
        const gift = await createGift();
        const redeemPath = `/api/gifts/${gift.get('token')}/redeem/`;

        await firstAgent.loginAs(firstEmail);
        await secondAgent.loginAs(secondEmail);

        const settledResults = await Promise.allSettled([
          firstAgent.post(redeemPath).body({}),
          secondAgent.post(redeemPath).body({}),
        ]);

        assert.equal(settledResults[0].status, 'fulfilled');
        assert.equal(settledResults[1].status, 'fulfilled');

        const responses = settledResults.map((result) => result.value);
        const statusCodes = responses.map((response) => response.statusCode).sort((a, b) => a - b);
        const successResponses = responses.filter((response) => response.statusCode === 200);
        const failureResponses = responses.filter((response) => response.statusCode === 400);

        assert.deepEqual(statusCodes, [200, 400]);
        assert.equal(successResponses.length, 1);
        assert.equal(failureResponses.length, 1);
        assert.equal(failureResponses[0].body.errors[0].message, errorMessages.alreadyRedeemed);

        await gift.refresh();

        const firstMember = await models.Member.findOne(
          { email: firstEmail },
          { require: true, withRelated: ['products'] },
        );
        const secondMember = await models.Member.findOne(
          { email: secondEmail },
          { require: true, withRelated: ['products'] },
        );
        const giftMembers = [firstMember, secondMember].filter(
          (member) => member.get('status') === 'gift',
        );
        const freeMembers = [firstMember, secondMember].filter(
          (member) => member.get('status') === 'free',
        );

        assert.equal(gift.get('status'), 'redeemed');
        assert.ok(gift.get('redeemed_at'));
        assert.ok(gift.get('consumes_at'));
        assert.equal(giftMembers.length, 1);
        assert.equal(freeMembers.length, 1);
        assert.equal(giftMembers[0].related('products').length, 1);
        assert.equal(giftMembers[0].related('products').models[0].id, paidProduct.id);
        assert.equal(freeMembers[0].related('products').length, 0);
        assert.equal(gift.get('redeemer_member_id'), giftMembers[0].id);
      });
    });

    describe('Anonymous visitor (gift redemption via magic link)', function () {
      describe('New member', function () {
        it('signs up and redeems a gift during magic link confirmation', async function () {
          mockManager.mockLabsDisabled('automations');

          const email = 'gift-redemption-member@test.com';
          const gift = await createGift();
          const originalWelcomePageUrl = paidProduct.get('welcome_page_url');
          const redirectUrl = new URL(urlUtils.getSiteUrl());
          redirectUrl.hash = '#/portal/account?giftRedemption=true';

          // Verify the member does not exist before the magic link flow
          const existingMember = await models.Member.findOne({ email }, { require: false });
          assert.equal(
            existingMember,
            null,
            'Member should not exist before magic link confirmation',
          );

          let freeWelcomeAutomation;
          let paidWelcomeAutomation;

          try {
            // Set up both free and paid welcome email automations to verify gift
            // redemption picks the paid welcome email (not the free one).
            const emailDesignSetting = await models.EmailDesignSetting.findOne(
              { slug: 'default-automated-email' },
              { require: true },
            );
            freeWelcomeAutomation = await models.Automation.add({
              name: 'Free welcome email',
              slug: 'member-welcome-email-free',
              status: 'active',
            });
            await models.WelcomeEmailAutomatedEmail.add({
              welcome_email_automation_id: freeWelcomeAutomation.id,
              delay_days: 0,
              subject: 'Welcome to the site!',
              lexical: JSON.stringify({
                root: { children: [{ type: 'paragraph', children: [{ text: 'Welcome' }] }] },
              }),
              email_design_setting_id: emailDesignSetting.id,
            });
            paidWelcomeAutomation = await models.Automation.add({
              name: 'Paid welcome email',
              slug: 'member-welcome-email-paid',
              status: 'active',
            });
            await models.WelcomeEmailAutomatedEmail.add({
              welcome_email_automation_id: paidWelcomeAutomation.id,
              delay_days: 0,
              subject: 'Welcome to the paid tier!',
              lexical: JSON.stringify({
                root: { children: [{ type: 'paragraph', children: [{ text: 'Welcome paid' }] }] },
              }),
              email_design_setting_id: emailDesignSetting.id,
            });

            await models.Product.edit(
              {
                welcome_page_url: '',
              },
              {
                id: paidProduct.id,
              },
            );

            const magicLink = await membersService.api.getMagicLink(email, 'subscribe', {
              giftToken: gift.get('token'),
              name: 'Gift Receiver',
            });
            const token = new URL(magicLink).searchParams.get('token');

            const res = await membersAgent
              .get(`/?token=${token}&action=subscribe&r=${encodeURIComponent(redirectUrl.href)}`)
              .expectStatus(302)
              .expectHeader('Set-Cookie', /members-ssr.*/);

            const location = new URL(res.headers.location, urlUtils.getSiteUrl());
            const [hashPath, hashQueryString] = location.hash.slice(1).split('?');
            const hashParams = new URLSearchParams(hashQueryString);

            await DomainEvents.allSettled();

            // Verify a new member was created with status 'gift'
            const member = await models.Member.findOne({ email }, { require: true });
            assert.equal(member.get('name'), 'Gift Receiver');
            assert.equal(member.get('email'), email);
            assert.equal(member.get('status'), 'gift');

            // Verify the gift was redeemed
            await gift.refresh();
            assert.equal(gift.get('status'), 'redeemed');
            assert.equal(gift.get('redeemer_member_id'), member.id);
            assert.ok(gift.get('redeemed_at'));
            assert.ok(gift.get('consumes_at'));

            // Verify the paid welcome automation enqueued a run for this gift member
            // (and the free welcome automation did NOT — gift redemption is a paid-tier experience)
            const welcomeRuns = await models.WelcomeEmailAutomationRun.findAll({
              filter: parseCondition(`member_id:'${member.id}'`),
            });
            assert.equal(
              welcomeRuns.length,
              1,
              'Should enqueue exactly one welcome email automation run for gift member',
            );
            assert.equal(
              welcomeRuns.models[0].get('welcome_email_automation_id'),
              paidWelcomeAutomation.id,
              'Should enqueue the paid welcome email automation, not the free one',
            );

            // Verify gift subscription redeemed staff notification was sent,
            // and that no other unwanted staff notifications were sent (i.e. no "Free member signup" email)
            // The redemption notification runs after commit, outside DomainEvents.
            await mockManager.assert.sentEmailEventually({
              subject: /gift subscription redeemed/i,
              to: 'jbloggs@example.com',
            });
            mockManager.assert.sentEmailCount(1);

            // Verify the redirect URL was used
            assert.equal(location.searchParams.get('action'), 'subscribe');
            assert.equal(location.searchParams.get('success'), 'true');
            assert.equal(hashPath, '/portal/account');
            assert.equal(hashParams.get('giftRedemption'), 'true');
          } finally {
            await models.Product.edit(
              {
                welcome_page_url: originalWelcomePageUrl,
              },
              {
                id: paidProduct.id,
              },
            );

            for (const automation of [freeWelcomeAutomation, paidWelcomeAutomation]) {
              if (!automation) {
                continue;
              }
              const runs = await models.WelcomeEmailAutomationRun.findAll({
                filter: parseCondition(`welcome_email_automation_id:'${automation.id}'`),
              });
              for (const run of runs.models) {
                await models.WelcomeEmailAutomationRun.destroy({ id: run.id });
              }
              await models.Automation.destroy({ id: automation.id });
            }
          }
        });
      });

      describe('Existing member', function () {
        it('signs in and redeems a gift during magic link confirmation', async function () {
          mockManager.mockLabsDisabled('automations');

          const email = 'gift-existing-member@test.com';

          // Create member first
          const existingMember = await models.Member.add({
            email,
            name: 'Existing Member',
            email_disabled: false,
          });
          await DomainEvents.allSettled();

          const gift = await createGift();
          const originalWelcomePageUrl = paidProduct.get('welcome_page_url');
          const redirectUrl = new URL(urlUtils.getSiteUrl());
          redirectUrl.hash = '#/portal/account?giftRedemption=true';

          let freeWelcomeAutomation;
          let paidWelcomeAutomation;

          try {
            // Set up both free and paid welcome email automations to verify gift
            // redemption picks the paid welcome email (not the free one) — same as
            // the new-member case above.
            const emailDesignSetting = await models.EmailDesignSetting.findOne(
              { slug: 'default-automated-email' },
              { require: true },
            );
            freeWelcomeAutomation = await models.Automation.add({
              name: 'Free welcome email',
              slug: 'member-welcome-email-free',
              status: 'active',
            });
            await models.WelcomeEmailAutomatedEmail.add({
              welcome_email_automation_id: freeWelcomeAutomation.id,
              delay_days: 0,
              subject: 'Welcome to the site!',
              lexical: JSON.stringify({
                root: { children: [{ type: 'paragraph', children: [{ text: 'Welcome' }] }] },
              }),
              email_design_setting_id: emailDesignSetting.id,
            });
            paidWelcomeAutomation = await models.Automation.add({
              name: 'Paid welcome email',
              slug: 'member-welcome-email-paid',
              status: 'active',
            });
            await models.WelcomeEmailAutomatedEmail.add({
              welcome_email_automation_id: paidWelcomeAutomation.id,
              delay_days: 0,
              subject: 'Welcome to the paid tier!',
              lexical: JSON.stringify({
                root: { children: [{ type: 'paragraph', children: [{ text: 'Welcome paid' }] }] },
              }),
              email_design_setting_id: emailDesignSetting.id,
            });

            await models.Product.edit(
              {
                welcome_page_url: '',
              },
              {
                id: paidProduct.id,
              },
            );

            // The existing free member shouldn't have any welcome runs yet
            const runsBefore = await models.WelcomeEmailAutomationRun.findAll({
              filter: parseCondition(`member_id:'${existingMember.id}'`),
            });
            assert.equal(
              runsBefore.length,
              0,
              'Existing free member should have no welcome email runs before redemption',
            );

            const magicLink = await membersService.api.getMagicLink(email, 'subscribe', {
              giftToken: gift.get('token'),
            });
            const token = new URL(magicLink).searchParams.get('token');

            const res = await membersAgent
              .get(`/?token=${token}&action=subscribe&r=${encodeURIComponent(redirectUrl.href)}`)
              .expectStatus(302)
              .expectHeader('Set-Cookie', /members-ssr.*/);

            const location = new URL(res.headers.location, urlUtils.getSiteUrl());

            const [hashPath, hashQueryString] = location.hash.slice(1).split('?');
            const hashParams = new URLSearchParams(hashQueryString);

            await DomainEvents.allSettled();

            // Verify the member has now status "gift"
            const member = await models.Member.findOne({ email }, { require: true });
            assert.equal(member.get('status'), 'gift');
            assert.equal(member.get('name'), 'Existing Member'); // Original name

            // Verify the gift was redeemed
            await gift.refresh();
            assert.equal(gift.get('status'), 'redeemed');
            assert.equal(gift.get('redeemer_member_id'), member.id);
            assert.ok(gift.get('redeemed_at'));
            assert.ok(gift.get('consumes_at'));

            // Verify the paid welcome automation enqueued a run for this member,
            // and that the free welcome automation did NOT (gift redemption
            // delivers the paid welcome email regardless of pre-redemption status).
            const welcomeRuns = await models.WelcomeEmailAutomationRun.findAll({
              filter: parseCondition(`member_id:'${member.id}'`),
            });
            assert.equal(
              welcomeRuns.length,
              1,
              'Should enqueue exactly one welcome email automation run for an existing free member redeeming a gift',
            );
            assert.equal(
              welcomeRuns.models[0].get('welcome_email_automation_id'),
              paidWelcomeAutomation.id,
              'Should enqueue the paid welcome email automation, not the free one',
            );

            // Verify gift subscription redeemed staff notification was sent
            mockManager.assert.sentEmail({
              subject: /gift subscription redeemed/i,
              to: 'jbloggs@example.com',
            });

            // Verify the redirect URL was used
            assert.equal(location.searchParams.get('action'), 'subscribe');
            assert.equal(location.searchParams.get('success'), 'true');
            assert.equal(hashPath, '/portal/account');
            assert.equal(hashParams.get('giftRedemption'), 'true');
          } finally {
            await models.Product.edit(
              {
                welcome_page_url: originalWelcomePageUrl,
              },
              {
                id: paidProduct.id,
              },
            );

            for (const automation of [freeWelcomeAutomation, paidWelcomeAutomation]) {
              if (!automation) {
                continue;
              }
              const runs = await models.WelcomeEmailAutomationRun.findAll({
                filter: parseCondition(`welcome_email_automation_id:'${automation.id}'`),
              });
              for (const run of runs.models) {
                await models.WelcomeEmailAutomationRun.destroy({ id: run.id });
              }
              await models.Automation.destroy({ id: automation.id });
            }
          }
        });
      });

      it('fails gift redemption on a second magic link exchange attempt', async function () {
        const firstEmail = 'gift-magic-first@test.com';
        const secondEmail = 'gift-magic-second@test.com';
        const gift = await createGift();
        const originalWelcomePageUrl = paidProduct.get('welcome_page_url');
        const redirectUrl = new URL(urlUtils.getSiteUrl());
        redirectUrl.hash = '#/portal/account?giftRedemption=true';

        try {
          await models.Product.edit(
            {
              welcome_page_url: '',
            },
            {
              id: paidProduct.id,
            },
          );

          // Create two magic links for two different members, both with the same gift token
          const firstMagicLink = await membersService.api.getMagicLink(firstEmail, 'subscribe', {
            giftToken: gift.get('token'),
            name: 'First Redeemer',
          });
          const firstToken = new URL(firstMagicLink).searchParams.get('token');

          const secondMagicLink = await membersService.api.getMagicLink(secondEmail, 'subscribe', {
            giftToken: gift.get('token'),
            name: 'Second Redeemer',
          });
          const secondToken = new URL(secondMagicLink).searchParams.get('token');

          // First member redeems the gift successfully
          const firstRes = await membersAgent
            .get(`/?token=${firstToken}&action=subscribe&r=${encodeURIComponent(redirectUrl.href)}`)
            .expectStatus(302)
            .expectHeader('Set-Cookie', /members-ssr.*/);

          const firstLocation = new URL(firstRes.headers.location, urlUtils.getSiteUrl());
          assert.equal(firstLocation.searchParams.get('success'), 'true');

          await gift.refresh();
          const firstMember = await models.Member.findOne({ email: firstEmail }, { require: true });
          assert.equal(gift.get('status'), 'redeemed');
          assert.equal(gift.get('redeemer_member_id'), firstMember.id);

          // Second member tries to redeem the same gift — should fail
          const secondRes = await membersAgent
            .get(
              `/?token=${secondToken}&action=subscribe&r=${encodeURIComponent(redirectUrl.href)}`,
            )
            .expectStatus(302);

          const secondLocation = new URL(secondRes.headers.location, urlUtils.getSiteUrl());
          assert.equal(secondLocation.searchParams.get('success'), 'false');

          // Verify the gift was not re-assigned to the second member
          await gift.refresh();
          assert.equal(gift.get('status'), 'redeemed');
          assert.equal(gift.get('redeemer_member_id'), firstMember.id);
        } finally {
          await models.Product.edit(
            {
              welcome_page_url: originalWelcomePageUrl,
            },
            {
              id: paidProduct.id,
            },
          );
        }
      });

      describe('Restricted signup sites', function () {
        // Every test here sends a magic link from the same IP, which would otherwise exceed the sign-in enumeration limit
        beforeEach(async function () {
          await dbUtils.truncate('brute');
          resetRateLimits();
        });

        async function sendGiftMagicLink({ email, giftToken }, expectedStatus) {
          const { text: integrityToken } = await membersAgent
            .get('/api/integrity-token/')
            .expectStatus(200);

          return membersAgent
            .post('/api/send-magic-link/')
            .body({
              email,
              emailType: 'subscribe',
              giftToken,
              integrityToken,
            })
            .expectStatus(expectedStatus);
        }

        function getMagicLinkToken(email) {
          const mail = mockManager.assert.sentEmail({ to: email });
          const [url] = mail.text.match(/https?:\/\/[^\s]+\/members\/\?token=[^\s]+/);
          return new URL(url).searchParams.get('token');
        }

        it('lets a new member redeem a gift on a paid-members-only site', async function () {
          mockManager.mockSetting('members_signup_access', 'paid');

          const email = 'gift-paid-only-redeemer@test.com';
          const gift = await createGift();

          await sendGiftMagicLink({ email, giftToken: gift.get('token') }, 201);

          const token = getMagicLinkToken(email);

          await membersAgent
            .get(`/?token=${token}&action=subscribe`)
            .expectStatus(302)
            .expectHeader('Set-Cookie', /members-ssr.*/);

          await DomainEvents.allSettled();

          const member = await models.Member.findOne({ email }, { require: true });
          assert.equal(member.get('status'), 'gift');

          await gift.refresh();
          assert.equal(gift.get('status'), 'redeemed');
          assert.equal(gift.get('redeemer_member_id'), member.id);
        });

        it('lets an existing free member redeem a gift while signed out on a paid-members-only site', async function () {
          mockManager.mockSetting('members_signup_access', 'paid');

          const email = 'gift-paid-only-existing-free@test.com';
          const existingMember = await models.Member.add({
            email,
            name: 'Existing Free Member',
            email_disabled: false,
          });
          await DomainEvents.allSettled();
          assert.equal(existingMember.get('status'), 'free');

          const gift = await createGift();

          await sendGiftMagicLink({ email, giftToken: gift.get('token') }, 201);

          const token = getMagicLinkToken(email);

          await membersAgent
            .get(`/?token=${token}&action=subscribe`)
            .expectStatus(302)
            .expectHeader('Set-Cookie', /members-ssr.*/);

          await DomainEvents.allSettled();

          const member = await models.Member.findOne({ email }, { require: true });
          assert.equal(member.id, existingMember.id);
          assert.equal(member.get('status'), 'gift');

          await gift.refresh();
          assert.equal(gift.get('status'), 'redeemed');
          assert.equal(gift.get('redeemer_member_id'), member.id);
        });

        it('rejects a gift that does not exist on a paid-members-only site', async function () {
          mockManager.mockSetting('members_signup_access', 'paid');

          const email = 'gift-paid-only-missing@test.com';

          const res = await sendGiftMagicLink(
            {
              email,
              giftToken: 'gift-token-does-not-exist',
            },
            404,
          );

          assert.equal(res.body.errors[0].message, errorMessages.notFound);

          mockManager.assert.sentEmailCount(0);
          assert.equal(await models.Member.findOne({ email }, { require: false }), null);
        });

        it('rejects an already redeemed gift on a paid-members-only site', async function () {
          mockManager.mockSetting('members_signup_access', 'paid');

          const email = 'gift-paid-only-redeemed@test.com';
          const gift = await createGift({ status: 'redeemed', redeemed_at: new Date() });

          const res = await sendGiftMagicLink({ email, giftToken: gift.get('token') }, 400);

          assert.equal(res.body.errors[0].message, errorMessages.alreadyRedeemed);

          mockManager.assert.sentEmailCount(0);
          assert.equal(await models.Member.findOne({ email }, { require: false }), null);
        });

        it('rejects an expired gift on a paid-members-only site', async function () {
          mockManager.mockSetting('members_signup_access', 'paid');

          const email = 'gift-paid-only-expired@test.com';
          const gift = await createGift({
            status: 'expired',
            expired_at: new Date('2026-04-08T10:00:00.000Z'),
            expires_at: new Date('2026-04-08T10:00:00.000Z'),
          });

          const res = await sendGiftMagicLink({ email, giftToken: gift.get('token') }, 400);

          assert.equal(res.body.errors[0].message, errorMessages.expired);
          assert.equal(res.body.errors[0].code, 'GIFT_EXPIRED');

          mockManager.assert.sentEmailCount(0);
          assert.equal(await models.Member.findOne({ email }, { require: false }), null);
        });

        it('rejects a refunded gift on a paid-members-only site', async function () {
          mockManager.mockSetting('members_signup_access', 'paid');

          const email = 'gift-paid-only-refunded@test.com';
          const gift = await createGift({
            status: 'refunded',
            refunded_at: new Date('2026-04-08T10:00:00.000Z'),
          });

          const res = await sendGiftMagicLink({ email, giftToken: gift.get('token') }, 400);

          assert.equal(res.body.errors[0].message, errorMessages.refunded);
          assert.equal(res.body.errors[0].code, 'GIFT_REFUNDED');

          mockManager.assert.sentEmailCount(0);
          assert.equal(await models.Member.findOne({ email }, { require: false }), null);
        });

        it('creates no free member when the gift is redeemed before the link is used on a paid-members-only site', async function () {
          mockManager.mockSetting('members_signup_access', 'paid');

          const firstEmail = 'gift-paid-only-first@test.com';
          const secondEmail = 'gift-paid-only-second@test.com';
          const gift = await createGift();

          await sendGiftMagicLink({ email: firstEmail, giftToken: gift.get('token') }, 201);
          await sendGiftMagicLink(
            {
              email: secondEmail,
              giftToken: gift.get('token'),
            },
            201,
          );

          const firstToken = getMagicLinkToken(firstEmail);
          const secondToken = getMagicLinkToken(secondEmail);

          await membersAgent.get(`/?token=${firstToken}&action=subscribe`).expectStatus(302);
          const secondRes = await membersAgent
            .get(`/?token=${secondToken}&action=subscribe`)
            .expectStatus(302);

          const secondLocation = new URL(secondRes.headers.location, urlUtils.getSiteUrl());
          assert.equal(secondLocation.searchParams.get('success'), 'false');

          // The member is created and the gift redeemed together, so the failed redemption must not leave a free member behind
          assert.equal(
            await models.Member.findOne({ email: secondEmail }, { require: false }),
            null,
          );
        });

        it('still rejects gift signups on an invite-only site', async function () {
          mockManager.mockSetting('members_signup_access', 'invite');

          const email = 'gift-invite-only-redeemer@test.com';
          const gift = await createGift();

          const res = await sendGiftMagicLink({ email, giftToken: gift.get('token') }, 400);

          assert.equal(
            res.body.errors[0].message,
            'This site is invite-only, contact the owner for access.',
          );

          mockManager.assert.sentEmailCount(0);
          await gift.refresh();
          assert.equal(gift.get('status'), 'purchased');
        });
      });
    });
  });

  describe('Continue a gift subscription as paid subscription', function () {
    let continueSequence = 0;

    async function setupGiftMember({
      cadence = 'year',
      duration = 1,
      consumesInDays = 30,
      tierId,
      giftTierId,
    } = {}) {
      continueSequence += 1;
      const paidTier = await getPaidTier();
      const effectiveTierId = tierId ?? paidTier.id;
      const effectiveGiftTierId = giftTierId ?? effectiveTierId;
      const email = `gift-continue-${continueSequence}@example.com`;

      const member = await membersService.api.members.create({
        email,
        name: `Gift Continuer ${continueSequence}`,
      });
      const identityToken = await membersService.api.getMemberIdentityToken(
        member.get('transient_id'),
      );

      const now = new Date();
      const consumesAt = new Date(now);
      consumesAt.setDate(consumesAt.getDate() + consumesInDays);

      const gift = await models.Gift.add({
        token: `gift-continue-token-${continueSequence}`,
        buyer_email: `gift-continue-buyer-${continueSequence}@example.com`,
        redeemer_member_id: member.id,
        tier_id: effectiveGiftTierId,
        cadence,
        duration,
        currency: 'usd',
        amount: 5000,
        stripe_checkout_session_id: `cs_gift_continue_${continueSequence}`,
        stripe_payment_intent_id: `pi_gift_continue_${continueSequence}`,
        checkout_started_at: now,
        consumes_at: consumesAt,
        expires_at: new Date('2030-01-01T00:00:00.000Z'),
        status: 'redeemed',
        purchased_at: now,
        redeemed_at: now,
      });

      await models.Member.edit(
        {
          status: 'gift',
          products: [
            {
              id: effectiveTierId,
              expiry_at: consumesAt,
            },
          ],
        },
        { id: member.id },
      );

      await DomainEvents.allSettled();

      return { member, identityToken, gift, paidTier, consumesAt };
    }

    it('applies remaining gift days as trial and continues to checkout on the same tier/cadence', async function () {
      const { identityToken, gift, paidTier } = await setupGiftMember({
        cadence: 'month',
        duration: 3,
        consumesInDays: 30,
      });

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          type: 'subscription',
          continueFromGift: true,
          identity: identityToken,
          metadata: {
            checkoutType: 'upgrade',
          },
        })
        .expectStatus(200);

      const checkoutSession = getLatestCheckoutSession();

      assert.ok(checkoutSession, 'Checkout session should be created');

      const trialDays = checkoutSession.subscription_data?.trial_period_days;
      assert.ok(trialDays, 'Should have trial_period_days set');
      assert.ok(
        trialDays >= 29 && trialDays <= 31,
        `Trial days should be approximately 30, got ${trialDays}`,
      );

      const priceId = checkoutSession.subscription_data?.items?.[0]?.plan;
      assert.ok(priceId, 'Checkout session should carry a Stripe price');

      const price = stripeMocker.prices.find((p) => p.id === priceId);
      assert.ok(price, 'Stripe price should exist in mocker');
      assert.equal(price.recurring?.interval, 'month', "Should use the gift's cadence");

      const giftRecord = await models.Gift.findOne({ token: gift.get('token') }, { require: true });
      assert.equal(giftRecord.get('status'), 'redeemed');
      assert.equal(giftRecord.get('tier_id'), paidTier.id);
    });

    it('marks the gift as consumed once the paid subscription activates', async function () {
      const { member, gift } = await setupGiftMember({ cadence: 'month', consumesInDays: 30 });

      // Starting point: gift redeemed, not yet consumed
      assert.equal(gift.get('status'), 'redeemed');
      assert.equal(gift.get('consumed_at'), null);

      const customer = stripeMocker.createCustomer({ email: member.get('email') });
      const price = await stripeMocker.getPriceForTier('default-product', 'month');

      await stripeMocker.createSubscription({ customer, price });
      await DomainEvents.allSettled();

      // Gift should now be consumed
      const giftAfterActivation = await models.Gift.findOne(
        { token: gift.get('token') },
        { require: true },
      );
      assert.equal(giftAfterActivation.get('status'), 'consumed');
      assert.ok(giftAfterActivation.get('consumed_at'), 'Gift should have consumed_at set');
    });

    it('removes the gift end date from the tier once the paid subscription activates', async function () {
      const { member, paidTier } = await setupGiftMember({ cadence: 'month', consumesInDays: 30 });

      const customer = stripeMocker.createCustomer({ email: member.get('email') });
      const price = await stripeMocker.getPriceForTier(paidTier.slug, 'month');

      await stripeMocker.createSubscription({ customer, price });
      await DomainEvents.allSettled();

      const memberAfterActivation = await models.Member.findOne(
        { id: member.id },
        { withRelated: ['products'], require: true },
      );
      assert.equal(memberAfterActivation.get('status'), 'paid');
      assert.deepEqual(
        memberAfterActivation
          .related('products')
          .map((tier) => ({ id: tier.id, expiry_at: tier.get('expiry_at') })),
        [{ id: paidTier.id, expiry_at: null }],
        'The paid tier should not keep the gift end date',
      );
    });

    it('does not enqueue a second paid welcome email when a gift member upgrades to paid', async function () {
      mockManager.mockLabsDisabled('automations');

      const { member, gift } = await setupGiftMember({ cadence: 'month', consumesInDays: 30 });

      let paidWelcomeAutomation;

      try {
        const emailDesignSetting = await models.EmailDesignSetting.findOne(
          { slug: 'default-automated-email' },
          { require: true },
        );
        paidWelcomeAutomation = await models.Automation.add({
          name: 'Paid welcome email',
          slug: 'member-welcome-email-paid',
          status: 'active',
        });
        await models.WelcomeEmailAutomatedEmail.add({
          welcome_email_automation_id: paidWelcomeAutomation.id,
          delay_days: 0,
          subject: 'Welcome to the paid tier!',
          lexical: JSON.stringify({
            root: { children: [{ type: 'paragraph', children: [{ text: 'Welcome paid' }] }] },
          }),
          email_design_setting_id: emailDesignSetting.id,
        });

        const runsBefore = await models.WelcomeEmailAutomationRun.findAll({
          filter: parseCondition(`member_id:'${member.id}'`),
        });

        const customer = stripeMocker.createCustomer({ email: member.get('email') });
        const price = await stripeMocker.getPriceForTier('default-product', 'month');

        await stripeMocker.createSubscription({ customer, price });
        await DomainEvents.allSettled();

        // Gift consumed, member upgraded to paid
        const giftAfterActivation = await models.Gift.findOne(
          { token: gift.get('token') },
          { require: true },
        );
        assert.equal(giftAfterActivation.get('status'), 'consumed');

        const memberAfterActivation = await models.Member.findOne(
          { id: member.id },
          { require: true },
        );
        assert.equal(memberAfterActivation.get('status'), 'paid');

        // No new paid welcome run should have been enqueued — the gift redemption
        // already onboarded this member with the paid welcome email.
        const runsAfter = await models.WelcomeEmailAutomationRun.findAll({
          filter: parseCondition(`member_id:'${member.id}'`),
        });
        assert.equal(
          runsAfter.length,
          runsBefore.length,
          'Should not enqueue a second paid welcome email on gift → paid transition',
        );
      } finally {
        if (paidWelcomeAutomation) {
          const runs = await models.WelcomeEmailAutomationRun.findAll({
            filter: parseCondition(`welcome_email_automation_id:'${paidWelcomeAutomation.id}'`),
          });
          for (const run of runs.models) {
            await models.WelcomeEmailAutomationRun.destroy({ id: run.id });
          }
          await models.Automation.destroy({ id: paidWelcomeAutomation.id });
        }
      }
    });

    it('Returns 401 for unauthenticated members', async function () {
      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          type: 'subscription',
          continueFromGift: true,
          metadata: {
            checkoutType: 'upgrade',
          },
        })
        .expectStatus(401);
    });

    it('Returns 400 when member is not a gift member', async function () {
      const paidTier = await getPaidTier();
      const email = 'gift-continue-not-gift@example.com';

      const member = await membersService.api.members.create({ email, name: 'Not A Gift Member' });
      const identityToken = await membersService.api.getMemberIdentityToken(
        member.get('transient_id'),
      );

      // Deliberately leave the member as a free member — no status change, no gift record.
      // Verify we still reject even if a stale gift exists on another member.
      await models.Gift.add({
        token: 'gift-continue-unrelated-token',
        buyer_email: 'gift-continue-unrelated@example.com',
        redeemer_member_id: null,
        tier_id: paidTier.id,
        cadence: 'year',
        duration: 1,
        currency: 'usd',
        amount: 5000,
        stripe_checkout_session_id: 'cs_gift_continue_unrelated',
        stripe_payment_intent_id: 'pi_gift_continue_unrelated',
        checkout_started_at: new Date(),
        consumes_at: null,
        expires_at: new Date('2030-01-01T00:00:00.000Z'),
        status: 'purchased',
        purchased_at: new Date(),
      });

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          type: 'subscription',
          continueFromGift: true,
          identity: identityToken,
          metadata: {
            checkoutType: 'upgrade',
          },
        })
        .expectStatus(400);
    });

    it('Returns 403 when gift tier is archived', async function () {
      const archivedTier = await tiersService.service.api.add({
        name: `Archived Gift Tier ${continueSequence + 1}`,
        type: 'paid',
        currency: 'USD',
        monthlyPrice: 500,
        yearlyPrice: 5000,
      });

      const { identityToken } = await setupGiftMember({
        cadence: 'year',
        consumesInDays: 30,
        tierId: archivedTier.id.toHexString(),
      });

      await tiersService.service.api.edit(archivedTier.id.toHexString(), { status: 'archived' });

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          type: 'subscription',
          continueFromGift: true,
          identity: identityToken,
          metadata: {
            checkoutType: 'upgrade',
          },
        })
        .expectStatus(403);
    });
  });

  describe('Read a member with an active gift subscription', function () {
    it('returns gift price details and correct nickname on the member subscription', async function () {
      const agent = membersAgent.duplicate();
      const email = `gift-api-shape-${giftSequence + 1}@example.com`;

      await agent.loginAs(email);

      const member = await models.Member.findOne({ email }, { require: true });
      const consumesAt = addYears(new Date('2026-04-07T10:00:00.000Z'), 1);

      const gift = await createGift({
        cadence: 'month',
        duration: 1,
        currency: 'eur',
        amount: 1500,
        redeemer_member_id: member.id,
        redeemed_at: new Date('2026-04-07T10:00:00.000Z'),
        consumes_at: consumesAt,
        status: 'redeemed',
      });

      await models.Member.edit(
        {
          status: 'gift',
          products: [{ id: paidProduct.id }],
        },
        { id: member.id },
      );

      const { body } = await agent.get('/api/member/').expectStatus(200);

      assert.equal(body.status, 'gift');
      assert.equal(
        body.subscriptions.length,
        1,
        'Gift members should receive a single synthetic subscription',
      );

      const subscription = body.subscriptions[0];
      assert.equal(subscription.plan.nickname, 'Gift subscription');
      assert.equal(subscription.price.nickname, 'Gift subscription');
      assert.equal(subscription.plan.amount, gift.get('amount'));
      assert.equal(subscription.plan.currency, gift.get('currency'));
      assert.equal(subscription.plan.interval, gift.get('cadence'));
      assert.equal(subscription.price.amount, gift.get('amount'));
      assert.equal(subscription.price.currency, gift.get('currency'));
      assert.equal(subscription.price.interval, gift.get('cadence'));
    });
  });
});
