const assert = require('node:assert/strict');
const { assertExists } = require('../../../../utils/assertions');
const sinon = require('sinon');
const logging = require('@tryghost/logging');
const stripe = require('stripe');
const i18n = require('../../../../../core/shared/i18n');
const StripeAPI = require('../../../../../core/server/services/stripe/stripe-api');
const { createTracer } = require('../../../../../core/server/lib/tracing/create-tracer');
const { createMeter } = require('../../../../../core/server/lib/tracing/create-meter');
const { stripeTracking } = require('../../../../../core/server/services/stripe/tracking');
const {
  NOTHING_COLLECTED,
} = require('../../../../../core/server/services/stripe-checkout-config/checkout-service');

i18n.init({ events: require('../../../../../core/server/lib/common/events') });

describe('StripeAPI', function () {
  const mockCustomerEmail = 'foo@example.com';
  const mockCustomerId = 'cust_mock_123456';
  const mockCustomerName = 'Example Customer';
  const SITE_UUID = '9b6c2f7e-2f0e-4c55-9d0a-1f4e3b7c6a11';
  const withoutTrace = ({ ghost_traceparent: _, ...metadata }) => metadata;
  const mockLabs = {
    isSet() {
      return false;
    },
  };
  const api = new StripeAPI({
    labs: mockLabs,
    tracking: stripeTracking({
      tracer: createTracer({ transport: { metric: () => Promise.resolve(null) }, logging }),
      meter: createMeter({ transport: { metric: () => Promise.resolve(null) }, logging }),
    }),
    siteUuid: () => SITE_UUID,
  });

  let mockStripe;
  let mockLabsIsSet;

  describe('rate limiting', function () {
    afterEach(function () {
      sinon.restore();
    });

    it('queues a burst beyond the per-second limit instead of rejecting it', async function () {
      sinon.stub(stripe, 'Stripe').returns({});
      api.configure({ secretKey: 'sk_test_123' });

      const bucket = api._rateLimitBucket;
      const burst = Math.ceil(bucket.capacity * 1.2);

      const start = Date.now();
      await Promise.all(Array.from({ length: burst }, () => bucket.throttle()));

      assert.ok(Date.now() - start >= 150, 'requests beyond the limit should wait for capacity');
    });
  });

  describe('createCheckoutSession', function () {
    beforeEach(function () {
      mockStripe = {
        checkout: {
          sessions: {
            create: sinon.stub().resolves(),
          },
        },
      };
      mockLabsIsSet = sinon.stub(mockLabs, 'isSet');
      sinon.stub(stripe, 'Stripe').returns(mockStripe);
      api.configure({
        checkoutSessionSuccessUrl: '/success',
        checkoutSessionCancelUrl: '/cancel',
        checkoutSetupSessionSuccessUrl: '/setup-success',
        checkoutSetupSessionCancelUrl: '/setup-cancel',
        billingPortalReturnUrl: '/billing-return',
        secretKey: '',
      });
    });

    afterEach(function () {
      sinon.restore();
    });

    it('Sends card as payment method if labs flag not enabled', async function () {
      await api.createCheckoutSession('priceId', null, {});

      assert.deepEqual(
        mockStripe.checkout.sessions.create.firstCall.firstArg.payment_method_types,
        ['card'],
      );
    });

    it('Sends no payment methods if labs flag is enabled', async function () {
      mockLabsIsSet.withArgs('additionalPaymentMethods').returns(true);
      await api.createCheckoutSession('priceId', null, {});

      assert.deepEqual(
        mockStripe.checkout.sessions.create.firstCall.firstArg.payment_method_types,
        undefined,
      );
    });

    it('sends success_url and cancel_url', async function () {
      await api.createCheckoutSession('priceId', null, {});

      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.success_url);
      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.cancel_url);
    });

    it('explicitly disables Managed Payments', async function () {
      await api.createCheckoutSession('priceId', null, {});

      assert.deepEqual(mockStripe.checkout.sessions.create.firstCall.firstArg.managed_payments, {
        enabled: false,
      });
    });

    it('sets valid trialDays', async function () {
      await api.createCheckoutSession('priceId', null, {
        trialDays: 12,
      });

      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.subscription_data.trial_from_plan,
        undefined,
      );
      assertExists(
        mockStripe.checkout.sessions.create.firstCall.firstArg.subscription_data.trial_period_days,
      );
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.subscription_data.trial_period_days,
        12,
      );
    });

    it('uses trial_from_plan without trialDays', async function () {
      await api.createCheckoutSession('priceId', null, {});

      assertExists(
        mockStripe.checkout.sessions.create.firstCall.firstArg.subscription_data.trial_from_plan,
      );
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.subscription_data.trial_from_plan,
        true,
      );
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.subscription_data.trial_period_days,
        undefined,
      );
    });

    it('ignores 0 trialDays', async function () {
      await api.createCheckoutSession('priceId', null, {
        trialDays: 0,
      });

      assertExists(
        mockStripe.checkout.sessions.create.firstCall.firstArg.subscription_data.trial_from_plan,
      );
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.subscription_data.trial_from_plan,
        true,
      );
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.subscription_data.trial_period_days,
        undefined,
      );
    });

    it('ignores null trialDays', async function () {
      await api.createCheckoutSession('priceId', null, {
        trialDays: null,
      });

      assertExists(
        mockStripe.checkout.sessions.create.firstCall.firstArg.subscription_data.trial_from_plan,
      );
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.subscription_data.trial_from_plan,
        true,
      );
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.subscription_data.trial_period_days,
        undefined,
      );
    });

    it('passes customer ID successfully to Stripe', async function () {
      const mockCustomer = {
        id: mockCustomerId,
        customer_email: mockCustomerEmail,
        name: 'Example Customer',
      };

      await api.createCheckoutSession('priceId', mockCustomer, {
        trialDays: null,
      });

      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.customer);
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.customer,
        'cust_mock_123456',
      );
    });

    it('passes email if no customer object provided', async function () {
      await api.createCheckoutSession('priceId', undefined, {
        customerEmail: mockCustomerEmail,
        trialDays: null,
      });

      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.customer_email);
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.customer_email,
        'foo@example.com',
      );
    });

    it('passes email if customer object provided w/o ID', async function () {
      const mockCustomer = {
        email: mockCustomerEmail,
        name: mockCustomerName,
      };

      await api.createCheckoutSession('priceId', mockCustomer, {
        trialDays: null,
      });

      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.customer_email);
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.customer_email,
        'foo@example.com',
      );
    });

    it('passes only one of customer ID and email', async function () {
      const mockCustomer = {
        id: mockCustomerId,
        email: mockCustomerEmail,
        name: mockCustomerName,
      };

      await api.createCheckoutSession('priceId', mockCustomer, {
        trialDays: null,
      });

      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.customer_email,
        undefined,
      );
      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.customer);
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.customer,
        'cust_mock_123456',
      );
    });
  });

  describe('createCheckoutSetupSession', function () {
    beforeEach(function () {
      mockStripe = {
        checkout: {
          sessions: {
            create: sinon.stub().resolves(),
          },
        },
      };
      mockLabsIsSet = sinon.stub(mockLabs, 'isSet');
      sinon.stub(stripe, 'Stripe').returns(mockStripe);
      api.configure({
        checkoutSessionSuccessUrl: '/success',
        checkoutSessionCancelUrl: '/cancel',
        checkoutSetupSessionSuccessUrl: '/setup-success',
        checkoutSetupSessionCancelUrl: '/setup-cancel',
        secretKey: '',
      });
    });

    afterEach(function () {
      sinon.restore();
    });

    it('createCheckoutSetupSession sends success_url and cancel_url', async function () {
      await api.createCheckoutSetupSession('priceId', {});

      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.success_url);
      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.cancel_url);
    });

    it('createCheckoutSetupSession explicitly disables Managed Payments', async function () {
      await api.createCheckoutSetupSession({ id: mockCustomerId, email: mockCustomerEmail }, {});

      assert.deepEqual(mockStripe.checkout.sessions.create.firstCall.firstArg.managed_payments, {
        enabled: false,
      });
    });

    it('createCheckoutSetupSession does not send currency if additionalPaymentMethods flag is off', async function () {
      mockLabsIsSet.withArgs('additionalPaymentMethods').returns(false);
      await api.createCheckoutSetupSession('priceId', { currency: 'usd' });

      assert.equal(mockStripe.checkout.sessions.create.firstCall.firstArg.currency, undefined);
    });

    it('createCheckoutSetupSession sends currency if additionalPaymentMethods flag is on', async function () {
      mockLabsIsSet.withArgs('additionalPaymentMethods').returns(true);
      await api.createCheckoutSetupSession('priceId', { currency: 'usd' });

      assert.equal(mockStripe.checkout.sessions.create.firstCall.firstArg.currency, 'usd');
    });
  });

  describe('checkout design', function () {
    const design = {
      buttonColor: '#ff5a1f',
      backgroundColor: '#ffffff',
      borderStyle: 'pill',
      fontFamily: 'roboto',
    };

    beforeEach(function () {
      mockStripe = {
        checkout: {
          sessions: {
            create: sinon.stub().resolves(),
          },
        },
      };
      sinon.stub(stripe, 'Stripe').returns(mockStripe);
      api.configure({
        checkoutSessionSuccessUrl: '/success',
        checkoutSessionCancelUrl: '/cancel',
        checkoutSetupSessionSuccessUrl: '/setup-success',
        checkoutSetupSessionCancelUrl: '/setup-cancel',
        secretKey: '',
      });
    });

    afterEach(function () {
      sinon.restore();
    });

    it('creates the session again without the design when Stripe refuses it', async function () {
      const logged = sinon.stub(logging, 'error');
      const refusal = Object.assign(new Error('Invalid font_family'), {
        type: 'StripeInvalidRequestError',
        param: 'branding_settings[font_family]',
      });
      mockStripe.checkout.sessions.create.onFirstCall().rejects(refusal);
      mockStripe.checkout.sessions.create.onSecondCall().resolves({ id: 'cs_unstyled' });

      const session = await api.createCheckoutSetupSession('priceId', {
        checkout: { design, asks: NOTHING_COLLECTED },
      });

      assert.equal(session.id, 'cs_unstyled');
      const [styled, unstyled] = mockStripe.checkout.sessions.create.getCalls();
      assert.deepEqual(styled.firstArg.branding_settings, {
        button_color: '#ff5a1f',
        background_color: '#ffffff',
        border_style: 'pill',
        font_family: 'roboto',
      });
      assert.equal(unstyled.firstArg.branding_settings, undefined);
      sinon.assert.calledOnce(logged);
    });

    it('reports Stripe refusing a previewed design, rather than hiding it', async function () {
      const refusal = Object.assign(new Error('Invalid font_family'), {
        type: 'StripeInvalidRequestError',
        param: 'branding_settings[font_family]',
      });
      mockStripe.checkout.sessions.create.rejects(refusal);

      await assert.rejects(
        api.createPreviewCheckoutSession('priceId', {
          successUrl: '/success',
          cancelUrl: '/cancel',
          trialDays: 0,
          expiresInSeconds: 31 * 60,
          checkout: { design, asks: NOTHING_COLLECTED },
        }),
        { errorType: 'ValidationError', property: 'design' },
      );
      sinon.assert.calledOnce(mockStripe.checkout.sessions.create);
    });

    it('creates the session again without shipping when Stripe refuses the countries', async function () {
      const logged = sinon.stub(logging, 'error');
      const refusal = Object.assign(new Error('Invalid allowed_countries'), {
        type: 'StripeInvalidRequestError',
        param: 'shipping_address_collection[allowed_countries][0]',
      });
      mockStripe.checkout.sessions.create.onFirstCall().rejects(refusal);
      mockStripe.checkout.sessions.create.onSecondCall().resolves({ id: 'cs_no_address' });

      const session = await api.createCheckoutSession('priceId', null, {
        checkout: {
          design: null,
          asks: { ...NOTHING_COLLECTED, shipping: { allowedCountries: ['XX'] } },
        },
      });

      assert.equal(session.id, 'cs_no_address');
      const [asking, plain] = mockStripe.checkout.sessions.create.getCalls();
      assert.deepEqual(asking.firstArg.shipping_address_collection, { allowed_countries: ['XX'] });
      assert.equal(plain.firstArg.shipping_address_collection, undefined);
      sinon.assert.calledOnce(logged);
    });

    it('creates the session again without the phone number when Stripe refuses it', async function () {
      const logged = sinon.stub(logging, 'error');
      const refusal = Object.assign(new Error('Invalid phone_number_collection'), {
        type: 'StripeInvalidRequestError',
        param: 'phone_number_collection[enabled]',
      });
      mockStripe.checkout.sessions.create.onFirstCall().rejects(refusal);
      mockStripe.checkout.sessions.create.onSecondCall().resolves({ id: 'cs_no_phone' });

      const session = await api.createCheckoutSession('priceId', null, {
        checkout: { design: null, asks: { ...NOTHING_COLLECTED, phone: {} } },
      });

      assert.equal(session.id, 'cs_no_phone');
      const [asking, plain] = mockStripe.checkout.sessions.create.getCalls();
      assert.deepEqual(asking.firstArg.phone_number_collection, { enabled: true });
      assert.equal(plain.firstArg.phone_number_collection, undefined);
      sinon.assert.calledOnce(logged);
    });

    // Stripe can store a refusal against an idempotency key, and would answer a retry sent with
    // different parameters under the same key with an error rather than a session.
    it('creates the session again under an idempotency key of its own', async function () {
      sinon.stub(logging, 'error');
      const refusal = Object.assign(new Error('Invalid font_family'), {
        type: 'StripeInvalidRequestError',
        param: 'branding_settings[font_family]',
      });
      mockStripe.checkout.sessions.create.callsFake((params) =>
        params.branding_settings ? Promise.reject(refusal) : Promise.resolve({ id: 'cs_gift' }),
      );
      const buyGift = () =>
        api.createGiftCheckoutSession({
          amount: 5000,
          currency: 'usd',
          tierName: 'Pro',
          cadence: 'year',
          duration: 1,
          successUrl: '/gift-success',
          cancelUrl: '/gift-cancel',
          metadata: { ghost_gift_id: 'gift_123' },
          idempotencyKey: 'gift_123',
          customer: null,
          checkout: { design, asks: NOTHING_COLLECTED },
        });

      // The buyer sends the same purchase twice, as a double click would.
      await buyGift();
      await buyGift();

      const keys = mockStripe.checkout.sessions.create
        .getCalls()
        .map((call) => call.args[1].idempotencyKey);
      assert.equal(keys[0], 'gift_123');
      assert.notEqual(keys[1], 'gift_123');
      // The same refusal retried lands on the same key, so Stripe answers the second purchase
      // with the session it made for the first.
      assert.deepEqual(keys.slice(2), keys.slice(0, 2));
    });

    it('does not retry a refusal of a parameter of the session’s own', async function () {
      const refusal = Object.assign(new Error('No such customer'), {
        type: 'StripeInvalidRequestError',
        param: 'customer',
      });
      mockStripe.checkout.sessions.create.rejects(refusal);

      await assert.rejects(
        api.createCheckoutSetupSession('priceId', {
          checkout: { design, asks: NOTHING_COLLECTED },
        }),
        refusal,
      );
      sinon.assert.calledOnce(mockStripe.checkout.sessions.create);
    });
  });

  describe('getCustomerIdByEmail', function () {
    describe('when no customer is found', function () {
      beforeEach(function () {
        mockStripe = {
          customers: {
            search: sinon.stub().resolves({
              data: [],
            }),
          },
        };
        sinon.stub(stripe, 'Stripe').returns(mockStripe);
        api.configure({
          secretKey: '',
        });
      });

      afterEach(function () {
        sinon.restore();
      });

      it('returns undefined', async function () {
        const stripeCustomerId = await api.getCustomerIdByEmail(mockCustomerEmail);

        assert.equal(stripeCustomerId, undefined);
      });
    });

    describe('when only one customer is found', function () {
      beforeEach(function () {
        mockStripe = {
          customers: {
            search: sinon.stub().resolves({
              data: [
                {
                  id: mockCustomerId,
                },
              ],
            }),
          },
        };
        sinon.stub(stripe, 'Stripe').returns(mockStripe);
        api.configure({
          secretKey: '',
        });
      });

      afterEach(function () {
        sinon.restore();
      });

      it('returns customer ID if customer exists', async function () {
        const stripeCustomerId = await api.getCustomerIdByEmail(mockCustomerEmail);

        assert.equal(stripeCustomerId, mockCustomerId);
      });
    });

    describe('when multiple customers are found', function () {
      beforeEach(function () {
        mockStripe = {
          customers: {
            search: sinon.stub().resolves({
              data: [
                {
                  id: 'recent_customer_id',
                  subscriptions: {
                    data: [{ current_period_end: 1000 }, { current_period_end: 9000 }],
                  },
                },
                {
                  id: 'customer_with_no_sub_id',
                  subscriptions: {
                    data: [],
                  },
                },
                {
                  id: 'old_customer_id',
                  subscriptions: {
                    data: [{ current_period_end: 5000 }],
                  },
                },
              ],
            }),
          },
        };
        sinon.stub(stripe, 'Stripe').returns(mockStripe);
        api.configure({
          secretKey: '',
        });
      });

      afterEach(function () {
        sinon.restore();
      });

      it('returns the customer with the most recent subscription', async function () {
        const stripeCustomerId = await api.getCustomerIdByEmail(mockCustomerEmail);

        assert.equal(stripeCustomerId, 'recent_customer_id');
      });
    });
  });

  describe('changeSubscriptionPrice', function () {
    /** Stripe's answer to the change, with `fields` set on the subscription. */
    function answered(fields) {
      return { id: 'sub_123', customer: 'cus_123', status: 'active', ...fields };
    }

    beforeEach(function () {
      mockStripe = {
        subscriptions: {
          update: sinon.stub(),
        },
      };
      sinon.stub(stripe, 'Stripe').returns(mockStripe);
      api.configure({
        secretKey: '',
        publicKey: 'pk_test_123',
      });
    });

    afterEach(function () {
      sinon.restore();
    });

    it('makes the change wait on its payment, reactivating the subscription', async function () {
      mockStripe.subscriptions.update.resolves(answered({ pending_update: null }));

      await api.changeSubscriptionPrice('sub_123', 'si_123', 'price_new', { endTrial: false });

      sinon.assert.calledOnceWithExactly(mockStripe.subscriptions.update, 'sub_123', {
        proration_behavior: 'always_invoice',
        payment_behavior: 'pending_if_incomplete',
        items: [{ id: 'si_123', price: 'price_new' }],
        cancel_at_period_end: false,
        metadata: { cancellation_reason: null },
        expand: ['latest_invoice.payment_intent'],
      });
    });

    it('ends the trial in the same update, as a later one discards a pending change', async function () {
      mockStripe.subscriptions.update.resolves(answered({ pending_update: null }));

      await api.changeSubscriptionPrice('sub_123', 'si_123', 'price_new', { endTrial: true });

      sinon.assert.calledOnce(mockStripe.subscriptions.update);
      assert.equal(mockStripe.subscriptions.update.args[0][1].trial_end, 'now');
    });

    it('marks the change for its discount to be removed, held with the change until it is paid', async function () {
      mockStripe.subscriptions.update.resolves(answered({ pending_update: null }));

      await api.changeSubscriptionPrice('sub_123', 'si_123', 'price_new', {
        endTrial: false,
        removeDiscount: true,
      });

      sinon.assert.calledOnce(mockStripe.subscriptions.update);
      const params = mockStripe.subscriptions.update.args[0][1];
      assert.deepEqual(params.metadata, {
        cancellation_reason: null,
        ghost_remove_discount: 'true',
      });
      // Stripe removes a discount sent with the change straight away, even while the change waits.
      assert.equal('discounts' in params, false);
    });

    it('reports no payment to complete once the change is made', async function () {
      mockStripe.subscriptions.update.resolves(
        answered({
          pending_update: null,
          latest_invoice: { payment_intent: { status: 'succeeded', client_secret: 'pi_secret' } },
        }),
      );

      const { pendingPayment } = await api.changeSubscriptionPrice(
        'sub_123',
        'si_123',
        'price_new',
        {
          endTrial: false,
        },
      );

      assert.equal(pendingPayment, null);
    });

    it('reports the payment a pending change waits on, with the key to confirm it', async function () {
      mockStripe.subscriptions.update.resolves(
        answered({
          pending_update: { expires_at: 1 },
          latest_invoice: {
            payment_intent: { status: 'requires_action', client_secret: 'pi_secret' },
          },
        }),
      );

      const { pendingPayment } = await api.changeSubscriptionPrice(
        'sub_123',
        'si_123',
        'price_new',
        {
          endTrial: false,
        },
      );

      assert.deepEqual(pendingPayment, {
        status: 'requires_action',
        clientSecret: 'pi_secret',
        publicKey: 'pk_test_123',
      });
    });

    it('fails when Stripe leaves a change pending without a payment to complete it', async function () {
      mockStripe.subscriptions.update.resolves(
        answered({ pending_update: { expires_at: 1 }, latest_invoice: { payment_intent: null } }),
      );

      await assert.rejects(
        api.changeSubscriptionPrice('sub_123', 'si_123', 'price_new', { endTrial: false }),
        { message: 'Stripe left a change of plan pending without a payment to complete it' },
      );
    });
  });

  describe('removePlanChangeDiscount', function () {
    beforeEach(function () {
      mockStripe = { subscriptions: { update: sinon.stub() } };
      sinon.stub(stripe, 'Stripe').returns(mockStripe);
      api.configure({ secretKey: '' });
    });

    afterEach(function () {
      sinon.restore();
    });

    it('removes every discount and clears the marker in one update', async function () {
      mockStripe.subscriptions.update.resolves({
        id: 'sub_123',
        customer: 'cus_123',
        status: 'active',
      });

      await api.removePlanChangeDiscount('sub_123');

      sinon.assert.calledOnceWithExactly(mockStripe.subscriptions.update, 'sub_123', {
        discounts: '',
        metadata: { ghost_remove_discount: null },
      });
    });
  });

  describe('updateSubscriptionItemPrice', function () {
    beforeEach(function () {
      mockStripe = {
        subscriptions: {
          update: sinon.stub().resolves({ id: 'sub_123', customer: 'cus_123', status: 'active' }),
        },
      };
      sinon.stub(stripe, 'Stripe').returns(mockStripe);
      api.configure({
        secretKey: '',
      });
    });

    afterEach(function () {
      sinon.restore();
    });

    it('reactivates a subscription that is set to cancel at period end', async function () {
      await api.updateSubscriptionItemPrice('sub_123', 'si_123', 'price_new', {
        cancellationReason: 'Changed plan',
      });

      sinon.assert.calledOnceWithExactly(mockStripe.subscriptions.update, 'sub_123', {
        proration_behavior: 'always_invoice',
        items: [{ id: 'si_123', price: 'price_new' }],
        cancel_at_period_end: false,
        metadata: { cancellation_reason: 'Changed plan' },
      });
    });

    it('leaves a scheduled cancellation and its reason unchanged when preserveCancellation is set', async function () {
      await api.updateSubscriptionItemPrice('sub_123', 'si_123', 'price_new', {
        prorationBehavior: 'none',
        preserveCancellation: true,
      });

      sinon.assert.calledOnceWithExactly(mockStripe.subscriptions.update, 'sub_123', {
        proration_behavior: 'none',
        items: [{ id: 'si_123', price: 'price_new' }],
      });
    });
  });

  describe('createCheckoutSession automatic tax flag', function () {
    beforeEach(function () {
      mockStripe = {
        checkout: {
          sessions: {
            create: sinon.stub().resolves(),
          },
        },
        customers: {
          create: sinon.stub().resolves(),
        },
      };
      mockLabsIsSet = sinon.stub(mockLabs, 'isSet');
      mockLabsIsSet.withArgs('stripeAutomaticTax').returns(true);
      sinon.stub(stripe, 'Stripe').returns(mockStripe);
      api.configure({
        checkoutSessionSuccessUrl: '/success',
        checkoutSessionCancelUrl: '/cancel',
        checkoutSetupSessionSuccessUrl: '/setup-success',
        checkoutSetupSessionCancelUrl: '/setup-cancel',
        secretKey: '',
        enableAutomaticTax: true,
      });
    });

    afterEach(function () {
      sinon.restore();
    });

    it('createCheckoutSession adds customer_update if automatic tax flag is enabled and customer is not undefined', async function () {
      const mockCustomer = {
        id: mockCustomerId,
        customer_email: mockCustomerEmail,
        name: 'Example Customer',
      };

      await api.createCheckoutSession('priceId', mockCustomer, {
        trialDays: null,
      });
      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.customer_update);
      assert.deepEqual(mockStripe.checkout.sessions.create.firstCall.firstArg.customer_update, {
        address: 'auto',
        name: 'auto',
      });
    });

    it('createCheckoutSession does not add customer_update if automatic tax flag is enabled and customer is undefined', async function () {
      await api.createCheckoutSession('priceId', undefined, {
        trialDays: null,
      });
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.customer_update,
        undefined,
      );
    });

    it('createCheckoutSession does not add customer_update if automatic tax flag is disabled', async function () {
      const mockCustomer = {
        id: mockCustomerId,
        customer_email: mockCustomerEmail,
        name: 'Example Customer',
      };
      // set enableAutomaticTax: false
      api.configure({
        checkoutSessionSuccessUrl: '/success',
        checkoutSessionCancelUrl: '/cancel',
        checkoutSetupSessionSuccessUrl: '/setup-success',
        checkoutSetupSessionCancelUrl: '/setup-cancel',
        secretKey: '',
        enableAutomaticTax: false,
      });
      await api.createCheckoutSession('priceId', mockCustomer, {
        trialDays: null,
      });
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.customer_update,
        undefined,
      );
    });

    it('createCheckoutSession adds tax_id_collection when automatic tax flag is enabled', async function () {
      const mockCustomer = {
        id: mockCustomerId,
        customer_email: mockCustomerEmail,
        name: mockCustomerName,
      };

      await api.createCheckoutSession('priceId', mockCustomer, {
        trialDays: null,
      });
      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.tax_id_collection);
      assert.deepEqual(mockStripe.checkout.sessions.create.firstCall.firstArg.tax_id_collection, {
        enabled: true,
      });
    });

    it('createCheckoutSession does not add tax_id_collection when automatic tax flag is disabled', async function () {
      const mockCustomer = {
        id: mockCustomerId,
        customer_email: mockCustomerEmail,
        name: mockCustomerName,
      };
      // set enableAutomaticTax: false
      api.configure({
        checkoutSessionSuccessUrl: '/success',
        checkoutSessionCancelUrl: '/cancel',
        checkoutSetupSessionSuccessUrl: '/setup-success',
        checkoutSetupSessionCancelUrl: '/setup-cancel',
        secretKey: '',
        enableAutomaticTax: false,
      });
      await api.createCheckoutSession('priceId', mockCustomer, {
        trialDays: null,
      });
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.tax_id_collection,
        undefined,
      );
    });
  });

  describe('createDonationCheckoutSession', function () {
    beforeEach(function () {
      mockStripe = {
        checkout: {
          sessions: {
            create: sinon.stub().resolves(),
          },
        },
      };
      mockLabsIsSet = sinon.stub(mockLabs, 'isSet');
      sinon.stub(stripe, 'Stripe').returns(mockStripe);
      api.configure({
        checkoutSessionSuccessUrl: '/success',
        checkoutSessionCancelUrl: '/cancel',
        checkoutSetupSessionSuccessUrl: '/setup-success',
        checkoutSetupSessionCancelUrl: '/setup-cancel',
        secretKey: '',
      });
    });

    afterEach(function () {
      sinon.restore();
    });

    it('createDonationCheckoutSession sends success_url and cancel_url', async function () {
      await api.createDonationCheckoutSession('priceId', {});

      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.success_url);
      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.cancel_url);
    });

    it('createDonationCheckoutSession explicitly disables Managed Payments', async function () {
      await api.createDonationCheckoutSession({
        priceId: 'priceId',
        successUrl: '/success',
        cancelUrl: '/cancel',
        metadata: {},
      });

      assert.deepEqual(mockStripe.checkout.sessions.create.firstCall.firstArg.managed_payments, {
        enabled: false,
      });
    });

    it('createDonationCheckoutSession does not send currency if additionalPaymentMethods flag is off', async function () {
      mockLabsIsSet.withArgs('additionalPaymentMethods').returns(false);
      await api.createDonationCheckoutSession('priceId', { currency: 'usd' });

      assert.equal(mockStripe.checkout.sessions.create.firstCall.firstArg.currency, undefined);
    });

    it('passes customer ID when a valid customer object is provided', async function () {
      const mockCustomer = {
        id: mockCustomerId,
        email: mockCustomerEmail,
        name: mockCustomerName,
      };

      await api.createDonationCheckoutSession({
        priceId: 'priceId',
        successUrl: '/success',
        cancelUrl: '/cancel',
        metadata: {},
        customer: mockCustomer,
      });

      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.customer);
      assert.equal(mockStripe.checkout.sessions.create.firstCall.firstArg.customer, mockCustomerId);
    });

    it('passes customer_email when no customer object is provided', async function () {
      await api.createDonationCheckoutSession({
        priceId: 'priceId',
        successUrl: '/success',
        cancelUrl: '/cancel',
        metadata: {},
        customerEmail: mockCustomerEmail,
      });

      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.customer_email);
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.customer_email,
        mockCustomerEmail,
      );
    });

    it('uses only customer when both customer and customerEmail are provided', async function () {
      const mockCustomer = {
        id: mockCustomerId,
        email: mockCustomerEmail,
        name: mockCustomerName,
      };

      await api.createDonationCheckoutSession({
        priceId: 'priceId',
        successUrl: '/success',
        cancelUrl: '/cancel',
        metadata: {},
        customer: mockCustomer,
        customerEmail: 'another_email@example.com',
      });

      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.customer);
      assert.equal(mockStripe.checkout.sessions.create.firstCall.firstArg.customer, mockCustomerId);
      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.customer_email,
        undefined,
      );
    });

    it('passes metadata correctly', async function () {
      const metadata = {
        ghost_donation: true,
      };

      await api.createDonationCheckoutSession({
        priceId: 'priceId',
        successUrl: '/success',
        cancelUrl: '/cancel',
        metadata,
        customer: null,
        customerEmail: mockCustomerEmail,
      });

      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.metadata);
      assert.deepEqual(
        withoutTrace(mockStripe.checkout.sessions.create.firstCall.firstArg.metadata),
        { ...metadata, ghost_site_uuid: SITE_UUID },
      );
    });

    it('passes custom fields correctly', async function () {
      await api.createDonationCheckoutSession({
        priceId: 'priceId',
        successUrl: '/success',
        cancelUrl: '/cancel',
        metadata: {},
        customer: null,
        customerEmail: mockCustomerEmail,
      });

      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.custom_fields);
      const customFields = mockStripe.checkout.sessions.create.firstCall.firstArg.custom_fields;
      assert.equal(customFields.length, 1);
    });

    it('has correct data for custom field message', async function () {
      await api.createDonationCheckoutSession({
        priceId: 'priceId',
        successUrl: '/success',
        cancelUrl: '/cancel',
        metadata: {},
        customer: null,
        customerEmail: mockCustomerEmail,
      });

      const customFields = mockStripe.checkout.sessions.create.firstCall.firstArg.custom_fields;
      assert.deepEqual(customFields[0], {
        key: 'donation_message',
        label: {
          type: 'custom',
          custom: 'Add a personal note',
        },
        type: 'text',
        optional: true,
      });
    });

    it('does not have more than 3 custom fields (stripe limitation)', async function () {
      await api.createDonationCheckoutSession({
        priceId: 'priceId',
        successUrl: '/success',
        cancelUrl: '/cancel',
        metadata: {},
        customer: null,
        customerEmail: mockCustomerEmail,
      });

      assert(mockStripe.checkout.sessions.create.firstCall.firstArg.custom_fields.length <= 3);
    });

    it('createDonationCheckoutSession adds customer_update when automatic tax is enabled and customer is provided', async function () {
      api.configure({
        checkoutSessionSuccessUrl: '/success',
        checkoutSessionCancelUrl: '/cancel',
        checkoutSetupSessionSuccessUrl: '/setup-success',
        checkoutSetupSessionCancelUrl: '/setup-cancel',
        secretKey: '',
        enableAutomaticTax: true,
      });

      const mockCustomer = {
        id: mockCustomerId,
        email: mockCustomerEmail,
        name: mockCustomerName,
      };

      await api.createDonationCheckoutSession({
        priceId: 'priceId',
        successUrl: '/success',
        cancelUrl: '/cancel',
        metadata: {},
        customer: mockCustomer,
      });

      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.customer_update);
      assert.deepEqual(mockStripe.checkout.sessions.create.firstCall.firstArg.customer_update, {
        address: 'auto',
        name: 'auto',
      });
    });

    it('createDonationCheckoutSession adds tax_id_collection when automatic tax is enabled', async function () {
      api.configure({
        checkoutSessionSuccessUrl: '/success',
        checkoutSessionCancelUrl: '/cancel',
        checkoutSetupSessionSuccessUrl: '/setup-success',
        checkoutSetupSessionCancelUrl: '/setup-cancel',
        secretKey: '',
        enableAutomaticTax: true,
      });

      await api.createDonationCheckoutSession({
        priceId: 'priceId',
        successUrl: '/success',
        cancelUrl: '/cancel',
        metadata: {},
        customer: null,
        customerEmail: mockCustomerEmail,
      });

      assertExists(mockStripe.checkout.sessions.create.firstCall.firstArg.tax_id_collection);
      assert.deepEqual(mockStripe.checkout.sessions.create.firstCall.firstArg.tax_id_collection, {
        enabled: true,
      });
    });

    it('createDonationCheckoutSession does not add tax_id_collection when automatic tax is disabled', async function () {
      api.configure({
        checkoutSessionSuccessUrl: '/success',
        checkoutSessionCancelUrl: '/cancel',
        checkoutSetupSessionSuccessUrl: '/setup-success',
        checkoutSetupSessionCancelUrl: '/setup-cancel',
        secretKey: '',
        enableAutomaticTax: false,
      });

      await api.createDonationCheckoutSession({
        priceId: 'priceId',
        successUrl: '/success',
        cancelUrl: '/cancel',
        metadata: {},
        customer: null,
        customerEmail: mockCustomerEmail,
      });

      assert.equal(
        mockStripe.checkout.sessions.create.firstCall.firstArg.tax_id_collection,
        undefined,
      );
    });
  });

  describe('createGiftCheckoutSession', function () {
    beforeEach(function () {
      mockStripe = {
        checkout: {
          sessions: {
            create: sinon.stub().resolves({ url: 'https://checkout.stripe.com/session' }),
          },
        },
      };

      sinon.stub(mockLabs, 'isSet');
      sinon.stub(stripe, 'Stripe').returns(mockStripe);

      api.configure({
        checkoutSessionSuccessUrl: '/success',
        checkoutSessionCancelUrl: '/cancel',
        checkoutSetupSessionSuccessUrl: '/setup-success',
        checkoutSetupSessionCancelUrl: '/setup-cancel',
        secretKey: '',
      });
    });

    afterEach(function () {
      sinon.restore();
    });

    it('creates a session with mode payment and inline price_data', async function () {
      await api.createGiftCheckoutSession({
        amount: 5000,
        currency: 'usd',
        tierName: 'Pro',
        cadence: 'year',
        duration: 1,
        successUrl: '/gift-success',
        cancelUrl: '/gift-cancel',
        metadata: { ghost_gift_id: 'gift_123' },
        idempotencyKey: 'gift_123',
      });

      const args = mockStripe.checkout.sessions.create.firstCall.firstArg;

      assert.equal(args.mode, 'payment');
      assert.equal(args.submit_type, 'pay');
      assert.equal(args.success_url, '/gift-success');
      assert.equal(args.cancel_url, '/gift-cancel');
      assert.equal(args.line_items[0].quantity, 1);
      assert.equal(args.line_items[0].price_data.unit_amount, 5000);
      assert.equal(args.line_items[0].price_data.currency, 'usd');
      assert.equal(
        args.line_items[0].price_data.product_data.name,
        'Gift subscription — Pro (1 year)',
      );
      assert.deepEqual(withoutTrace(args.metadata), {
        ghost_gift_id: 'gift_123',
        ghost_site_uuid: SITE_UUID,
      });
      assert.deepEqual(mockStripe.checkout.sessions.create.firstCall.args[1], {
        idempotencyKey: 'gift_123',
      });
    });

    it('explicitly disables Managed Payments', async function () {
      await api.createGiftCheckoutSession({
        amount: 5000,
        currency: 'usd',
        tierName: 'Pro',
        cadence: 'year',
        duration: 1,
        successUrl: '/gift-success',
        cancelUrl: '/gift-cancel',
        metadata: {},
      });

      assert.deepEqual(mockStripe.checkout.sessions.create.firstCall.firstArg.managed_payments, {
        enabled: false,
      });
    });

    it('uses 1 month label for monthly cadence', async function () {
      await api.createGiftCheckoutSession({
        amount: 1000,
        currency: 'usd',
        tierName: 'Basic',
        cadence: 'month',
        duration: 1,
        successUrl: '/gift-success',
        cancelUrl: '/gift-cancel',
        metadata: {},
      });

      const args = mockStripe.checkout.sessions.create.firstCall.firstArg;

      assert.equal(
        args.line_items[0].price_data.product_data.name,
        'Gift subscription — Basic (1 month)',
      );
    });

    it('pluralises cadence label when duration is greater than 1', async function () {
      await api.createGiftCheckoutSession({
        amount: 3000,
        currency: 'usd',
        tierName: 'Pro',
        cadence: 'month',
        duration: 3,
        successUrl: '/gift-success',
        cancelUrl: '/gift-cancel',
        metadata: {},
      });

      const args = mockStripe.checkout.sessions.create.firstCall.firstArg;

      assert.equal(
        args.line_items[0].price_data.product_data.name,
        'Gift subscription — Pro (3 months)',
      );
    });

    it('uses translated title and cadence labels', async function () {
      sinon.stub(i18n, 't').callsFake((key, options = {}) => {
        if (key === 'Gift subscription') {
          return 'Abonnement offert';
        }

        if (key === '{count} month') {
          return `${options.count} mois`;
        }

        return key;
      });

      await api.createGiftCheckoutSession({
        amount: 3000,
        currency: 'eur',
        tierName: 'Pro',
        cadence: 'month',
        duration: 3,
        successUrl: '/gift-success',
        cancelUrl: '/gift-cancel',
        metadata: {},
      });

      const args = mockStripe.checkout.sessions.create.firstCall.firstArg;

      assert.equal(
        args.line_items[0].price_data.product_data.name,
        'Abonnement offert — Pro (3 mois)',
      );
    });

    it('passes metadata through directly', async function () {
      const metadata = {
        ghost_gift: 'true',
        gift_token: 'token-xyz',
        tier_id: 'tier_123',
        cadence: 'month',
      };

      await api.createGiftCheckoutSession({
        amount: 1000,
        currency: 'usd',
        tierName: 'Basic',
        cadence: 'month',
        duration: 1,
        successUrl: '/gift-success',
        cancelUrl: '/gift-cancel',
        metadata,
      });

      const args = mockStripe.checkout.sessions.create.firstCall.firstArg;

      assert.deepEqual(withoutTrace(args.metadata), { ...metadata, ghost_site_uuid: SITE_UUID });
    });

    it('passes customer ID when customer is provided', async function () {
      await api.createGiftCheckoutSession({
        amount: 5000,
        currency: 'usd',
        tierName: 'Pro',
        cadence: 'year',
        duration: 1,
        successUrl: '/gift-success',
        cancelUrl: '/gift-cancel',
        metadata: {},
        customer: { id: mockCustomerId },
      });

      const args = mockStripe.checkout.sessions.create.firstCall.firstArg;

      assert.equal(args.customer, mockCustomerId);
    });

    it('passes customer email when no customer is provided', async function () {
      await api.createGiftCheckoutSession({
        amount: 5000,
        currency: 'usd',
        tierName: 'Pro',
        cadence: 'year',
        duration: 1,
        successUrl: '/gift-success',
        cancelUrl: '/gift-cancel',
        metadata: {},
        customerEmail: mockCustomerEmail,
      });

      const args = mockStripe.checkout.sessions.create.firstCall.firstArg;

      assert.equal(args.customer, undefined);
      assert.equal(args.customer_email, mockCustomerEmail);
    });

    it('uses only customer when both customer and customer email are provided', async function () {
      await api.createGiftCheckoutSession({
        amount: 5000,
        currency: 'usd',
        tierName: 'Pro',
        cadence: 'year',
        duration: 1,
        successUrl: '/gift-success',
        cancelUrl: '/gift-cancel',
        metadata: {},
        customer: { id: mockCustomerId },
        customerEmail: mockCustomerEmail,
      });

      const args = mockStripe.checkout.sessions.create.firstCall.firstArg;

      assert.equal(args.customer, mockCustomerId);
      assert.equal(args.customer_email, undefined);
    });

    it('enables invoice_creation and does not include custom_fields', async function () {
      await api.createGiftCheckoutSession({
        amount: 5000,
        currency: 'usd',
        tierName: 'Pro',
        cadence: 'year',
        duration: 1,
        successUrl: '/gift-success',
        cancelUrl: '/gift-cancel',
        metadata: {},
      });

      const args = mockStripe.checkout.sessions.create.firstCall.firstArg;

      assert.deepEqual(args.invoice_creation, { enabled: true });
      assert.equal(args.custom_fields, undefined);
    });

    it('sets customer_update when customer and automatic tax are enabled', async function () {
      api.configure({
        checkoutSessionSuccessUrl: '/success',
        checkoutSessionCancelUrl: '/cancel',
        checkoutSetupSessionSuccessUrl: '/setup-success',
        checkoutSetupSessionCancelUrl: '/setup-cancel',
        secretKey: '',
        enableAutomaticTax: true,
      });

      await api.createGiftCheckoutSession({
        amount: 5000,
        currency: 'usd',
        tierName: 'Pro',
        cadence: 'year',
        duration: 1,
        successUrl: '/gift-success',
        cancelUrl: '/gift-cancel',
        metadata: {},
        customer: { id: mockCustomerId },
      });

      const args = mockStripe.checkout.sessions.create.firstCall.firstArg;

      assert.deepEqual(args.customer_update, { address: 'auto', name: 'auto' });
    });

    it('does not set customer_update without customer', async function () {
      api.configure({
        checkoutSessionSuccessUrl: '/success',
        checkoutSessionCancelUrl: '/cancel',
        checkoutSetupSessionSuccessUrl: '/setup-success',
        checkoutSetupSessionCancelUrl: '/setup-cancel',
        secretKey: '',
        enableAutomaticTax: true,
      });

      await api.createGiftCheckoutSession({
        amount: 5000,
        currency: 'usd',
        tierName: 'Pro',
        cadence: 'year',
        duration: 1,
        successUrl: '/gift-success',
        cancelUrl: '/gift-cancel',
        metadata: {},
        customerEmail: mockCustomerEmail,
      });

      const args = mockStripe.checkout.sessions.create.firstCall.firstArg;

      assert.equal(args.customer_update, undefined);
    });

    it('adds tax_id_collection when automatic tax is enabled', async function () {
      api.configure({
        checkoutSessionSuccessUrl: '/success',
        checkoutSessionCancelUrl: '/cancel',
        checkoutSetupSessionSuccessUrl: '/setup-success',
        checkoutSetupSessionCancelUrl: '/setup-cancel',
        secretKey: '',
        enableAutomaticTax: true,
      });

      await api.createGiftCheckoutSession({
        amount: 5000,
        currency: 'usd',
        tierName: 'Pro',
        cadence: 'year',
        duration: 1,
        successUrl: '/gift-success',
        cancelUrl: '/gift-cancel',
        metadata: {},
        customerEmail: mockCustomerEmail,
      });

      const args = mockStripe.checkout.sessions.create.firstCall.firstArg;

      assertExists(args.tax_id_collection);
      assert.deepEqual(args.tax_id_collection, { enabled: true });
    });

    it('does not add tax_id_collection when automatic tax is disabled', async function () {
      api.configure({
        checkoutSessionSuccessUrl: '/success',
        checkoutSessionCancelUrl: '/cancel',
        checkoutSetupSessionSuccessUrl: '/setup-success',
        checkoutSetupSessionCancelUrl: '/setup-cancel',
        secretKey: '',
        enableAutomaticTax: false,
      });

      await api.createGiftCheckoutSession({
        amount: 5000,
        currency: 'usd',
        tierName: 'Pro',
        cadence: 'year',
        duration: 1,
        successUrl: '/gift-success',
        cancelUrl: '/gift-cancel',
        metadata: {},
        customerEmail: mockCustomerEmail,
      });

      const args = mockStripe.checkout.sessions.create.firstCall.firstArg;

      assert.equal(args.tax_id_collection, undefined);
    });
  });
});
