const assert = require('node:assert/strict');
const sinon = require('sinon');
const errors = require('@tryghost/errors');
const DomainEvents = require('@tryghost/domain-events');
const {
  LabelAddedToMembersEvent,
} = require('../../../../../../../core/shared/events/label-added-to-members-event');
const logging = require('@tryghost/logging');
const labs = require('../../../../../../../core/shared/labs');
const MemberRepository = require('../../../../../../../core/server/services/members/members-api/repositories/member-repository');
const { SubscriptionCreatedEvent } = require('../../../../../../../core/shared/events');

describe('MemberRepository', function () {
  let Automation;
  let Member;
  let MemberCancelEvent;
  let MemberEmailChangeEvent;
  let MemberNewsletter;
  let MemberPaidSubscriptionEvent;
  let MemberProductEvent;
  let MemberStatusEvent;
  let MemberSubscribeEvent;
  let mockOfferRedemption;
  let StripeCustomer;
  let StripeCustomerSubscription;
  let WelcomeEmailAutomationRun;
  let newslettersService;
  let offersAPI;
  let automationsApi;
  let productRepository;
  let stripeAPIService;
  let tokenService;
  let labsIsSet;

  /**
   * @param {Partial<Record<keyof ConstructorParameters<typeof MemberRepository>[0], any>>} overrides
   * @returns {MemberRepository}
   */
  const buildRepo = (overrides = {}) =>
    new MemberRepository({
      Automation,
      Member,
      MemberCancelEvent,
      MemberEmailChangeEvent,
      MemberNewsletter,
      MemberPaidSubscriptionEvent,
      MemberProductEvent,
      MemberStatusEvent,
      MemberSubscribeEventModel: MemberSubscribeEvent,
      MemberCreatedEvent: { add: sinon.stub().resolves() },
      SubscriptionCreatedEvent: { add: sinon.stub().resolves() },
      OfferRedemption: mockOfferRedemption,
      StripeCustomer,
      StripeCustomerSubscription,
      WelcomeEmailAutomationRun,
      newslettersService,
      offersAPI,
      automationsApi,
      productRepository,
      metafieldValues: { getValuesForMember: async () => undefined },
      stripeAPIService,
      tokenService,
      ...overrides,
    });

  beforeEach(function () {
    labsIsSet = sinon.stub(labs, 'isSet').returns(false);

    mockOfferRedemption = {
      add: sinon.stub().resolves(),
      findOne: sinon.stub().resolves(null),
    };

    Member = {
      transaction: sinon.stub().callsFake((callback) => {
        return callback({ executionPromise: Promise.resolve() });
      }),
      add: sinon.stub().resolves({
        id: 'member_id_123',
        get: sinon.stub().callsFake((key) => {
          const data = {
            email: 'test@example.com',
            name: 'Test Member',
            status: 'free',
            created_at: new Date(),
          };
          return data[key];
        }),
        related: sinon.stub().callsFake((relation) => {
          if (relation === 'products') {
            return { models: [] };
          }
          if (relation === 'newsletters') {
            return { models: [] };
          }
          return { models: [] };
        }),
        toJSON: sinon.stub().returns({
          id: 'member_id_123',
          email: 'test@example.com',
          name: 'Test Member',
          status: 'free',
        }),
      }),
    };

    MemberNewsletter = {
      bulkDestroy: sinon.stub().resolves(),
      getFilteredCollectionQuery: sinon.stub().resolves([]),
    };

    MemberCancelEvent = {
      add: sinon.stub().resolves(),
    };

    MemberEmailChangeEvent = {
      add: sinon.stub().resolves(),
    };

    MemberPaidSubscriptionEvent = {
      add: sinon.stub().resolves(),
      query: sinon.stub().returns({
        where: sinon.stub().returns({
          delete: sinon.stub().returns({
            transacting: sinon.stub().resolves(),
          }),
        }),
      }),
    };

    MemberProductEvent = {
      add: sinon.stub().resolves(),
    };

    WelcomeEmailAutomationRun = {
      add: sinon.stub().resolves(),
    };

    MemberStatusEvent = {
      add: sinon.stub().resolves(),
    };

    MemberSubscribeEvent = {
      add: sinon.stub().resolves(),
    };

    StripeCustomer = {
      add: sinon.stub().resolves(),
      findOne: sinon.stub().resolves(null),
      upsert: sinon.stub().resolves(),
    };

    StripeCustomerSubscription = {
      add: sinon.stub().resolves({
        get: sinon.stub().returns(),
      }),
      edit: sinon.stub().resolves({
        get: sinon.stub().returns(),
      }),
      findOne: sinon.stub().resolves(null),
      upsert: sinon.stub().resolves(),
    };

    newslettersService = {
      getDefaultNewsletters: sinon.stub().resolves([]),
      getAll: sinon.stub().resolves([]),
    };

    offersAPI = {
      ensureOfferForStripeCoupon: sinon.stub().resolves({
        id: 'offer_new',
      }),
    };

    automationsApi = {
      notify: sinon.stub().resolves(),
    };

    productRepository = {
      get: sinon.stub().resolves({
        get: sinon.stub().returns(),
        toJSON: sinon.stub().returns({}),
      }),
      update: sinon.stub().resolves({}),
      getDefaultProduct: sinon.stub().resolves(null),
    };

    stripeAPIService = {
      configured: false,
    };

    tokenService = {
      decodeToken: sinon.stub().resolves({}),
    };

    Automation = {
      findOne: sinon.stub().resolves({
        id: 'automation_id_free',
        get: sinon.stub().callsFake((key) => {
          const data = { status: 'active' };
          return data[key];
        }),
        related: sinon.stub().callsFake((relation) => {
          assert.equal(relation, 'welcomeEmailAutomatedEmail');
          return {
            id: 'automated_email_id_free',
            get: sinon.stub().callsFake((key) => {
              const data = { lexical: '{"root":{}}' };
              return data[key];
            }),
          };
        }),
      }),
    };
  });

  afterEach(function () {
    sinon.restore();
    // MemberRepository's constructor subscribes to DomainEvents on every build.
    // These tests construct the repository many times over a shared static
    // EventEmitter, so clear listeners between tests to avoid a leak warning
    // and to stop this file's listeners leaking into other files (isolate:false).
    DomainEvents.ee.removeAllListeners();
  });

  describe('#isComplimentarySubscription', function () {
    it('Does not error when subscription.plan is null', function () {
      const repo = buildRepo();
      repo.isComplimentarySubscription({});
    });
  });

  describe('#resolveContextSource', function () {
    it('Maps context to source', function () {
      const repo = buildRepo();

      let source = repo._resolveContextSource({
        import: true,
      });
      assert.equal(source, 'import');

      source = repo._resolveContextSource({
        importer: true,
      });
      assert.equal(source, 'import');

      source = repo._resolveContextSource({
        user: true,
      });
      assert.equal(source, 'admin');

      source = repo._resolveContextSource({
        user: true,
        api_key: true,
      });
      assert.equal(source, 'api');

      source = repo._resolveContextSource({
        api_key: true,
      });
      assert.equal(source, 'api');

      source = repo._resolveContextSource({});
      assert.equal(source, 'member');

      source = repo._resolveContextSource({
        generic_context: true,
      });
      assert.equal(source, 'member');
    });
  });

  describe('setComplimentarySubscription', function () {
    beforeEach(function () {
      Member = {
        findOne: sinon.stub().resolves({
          id: 'member_id_123',
          related: () => {
            return {
              fetch: () => {
                return {
                  models: [],
                };
              },
            };
          },
        }),
      };
    });

    it('throws an error when there is no default product', async function () {
      const repo = buildRepo({
        Member,
        stripeAPIService: {
          configured: true,
        },
        productRepository,
        OfferRedemption: mockOfferRedemption,
      });

      try {
        await repo.setComplimentarySubscription(
          {
            id: 'member_id_123',
          },
          {
            transacting: true,
          },
        );

        assert.fail('setComplimentarySubscription should have thrown');
      } catch (err) {
        assert.equal(err.message, 'Could not find Product "default"');
      }
    });

    it('uses the right options for fetching default product', async function () {
      productRepository = {
        getDefaultProduct: sinon.stub().resolves({
          toJSON: () => {
            return null;
          },
        }),
      };

      const repo = buildRepo({
        Member,
        stripeAPIService: {
          configured: true,
        },
        productRepository,
        OfferRedemption: mockOfferRedemption,
      });

      try {
        await repo.setComplimentarySubscription(
          {
            id: 'member_id_123',
          },
          {
            transacting: true,
            withRelated: ['labels'],
          },
        );

        assert.fail('setComplimentarySubscription should have thrown');
      } catch (err) {
        sinon.assert.calledWith(productRepository.getDefaultProduct, {
          withRelated: ['stripePrices'],
          transacting: true,
        });
        assert.equal(err.message, 'Could not find Product "default"');
      }
    });

    it('ignores non-complimentary zero-value prices when creating a complimentary subscription', async function () {
      const member = {
        id: 'member_id_123',
        get: sinon.stub().withArgs('email').returns('member@example.com'),
        related: () => {
          return {
            fetch: sinon.stub().resolves({
              models: [],
            }),
          };
        },
      };
      Member.findOne.resolves(member);

      const activeSubscriptionPrice = {
        stripe_price_id: 'price_active_subscription',
        nickname: 'Active Subscription',
        currency: 'usd',
        amount: 0,
      };
      const complimentaryPrice = {
        stripe_price_id: 'price_complimentary',
        nickname: 'Complimentary',
        currency: 'usd',
        amount: 0,
      };

      productRepository = {
        getDefaultProduct: sinon.stub().resolves({
          toJSON: () => {
            return {
              id: 'product_id_123',
              name: 'Default tier',
              description: null,
              stripePrices: [activeSubscriptionPrice],
            };
          },
        }),
        update: sinon.stub().resolves({
          toJSON: () => {
            return {
              stripePrices: [activeSubscriptionPrice, complimentaryPrice],
            };
          },
        }),
      };

      stripeAPIService = {
        configured: true,
        createCustomer: sinon.stub().resolves({
          id: 'cus_123',
          email: 'member@example.com',
          name: null,
        }),
        createSubscription: sinon.stub().resolves({
          id: 'sub_123',
          customer: 'cus_123',
        }),
      };

      StripeCustomer = {
        upsert: sinon.stub().resolves(),
      };

      const repo = buildRepo({
        Member,
        productRepository,
        OfferRedemption: mockOfferRedemption,
      });
      sinon.stub(repo, 'linkSubscription').resolves();

      await repo.setComplimentarySubscription(
        {
          id: 'member_id_123',
        },
        {
          transacting: true,
        },
      );

      sinon.assert.calledOnce(productRepository.update);
      sinon.assert.calledWith(
        stripeAPIService.createSubscription,
        'cus_123',
        'price_complimentary',
      );
      sinon.assert.neverCalledWith(
        stripeAPIService.createSubscription,
        'cus_123',
        'price_active_subscription',
      );
    });
  });

  describe('bulkEdit', function () {
    beforeEach(function () {
      Member.getLabelRelations = sinon.stub().resolves([]);
    });

    it('dispatches label additions successful inserts', async function () {
      const dispatch = sinon.spy(DomainEvents, 'dispatch');
      Member.getFilteredCollectionQuery = sinon.stub().returns({
        select: () => ({ distinct: async () => ['added', 'failed'].map((id) => ({ id })) }),
      });
      Member.lockForUpdate = sinon.stub().resolves();
      Member.bulkAdd = sinon.stub().callsFake(async (relations) => ({
        successful: 1,
        unsuccessful: 1,
        errors: [],
        unsuccessfulData: relations.filter((row) => row.member_id === 'failed'),
      }));

      const result = await buildRepo().bulkEdit(
        { action: 'addLabel', meta: { label: { id: 'label' } } },
        { all: true, context: { user: 'admin' } },
      );

      assert.equal(result.successful, 1);
      assert.equal(result.unsuccessful, 1);
      const events = dispatch.args
        .map(([event]) => event)
        .filter((event) => event instanceof LabelAddedToMembersEvent);
      assert.deepEqual(
        events.map((event) => event.data),
        [{ labelId: 'label', memberIds: ['added'] }],
      );
    });

    it('reports the members of a failed chunk as unsuccessful and keeps the committed chunks', async function () {
      const memberIds = Array.from(
        { length: 1001 },
        (_, i) => `member-${String(i).padStart(4, '0')}`,
      );
      const lockError = new Error('Lock wait timeout exceeded');
      Member.getFilteredCollectionQuery = sinon.stub().returns({
        select: () => ({ distinct: async () => memberIds.map((id) => ({ id })) }),
      });
      Member.lockForUpdate = sinon
        .stub()
        .callsFake(async (ids) => (ids.length === 1 ? Promise.reject(lockError) : ids));
      Member.bulkAdd = sinon.stub().callsFake(async (relations) => ({
        successful: relations.length,
        unsuccessful: 0,
        unsuccessfulData: [],
        errors: [],
      }));
      const result = await buildRepo().bulkEdit(
        { action: 'addLabel', meta: { label: { id: 'label-id' } } },
        { filter: 'status:free' },
      );
      assert.equal(result.successful, 1000);
      assert.equal(result.unsuccessful, 1);
      assert.deepEqual(result.unsuccessfulData, ['member-1000']);
      assert.equal(result.errors.length, 1);
      assert.equal(result.errors[0].message, 'Lock wait timeout exceeded');
      assert.equal(result.errors[0].errorDetails, 'member-1000');
    });
  });

  describe('newsletter subscriptions', function () {
    let existingNewsletters;

    beforeEach(async function () {
      existingNewsletters = [
        {
          id: 'newsletter_id_123',
          attributes: {
            status: 'active',
          },
          get: sinon.stub().withArgs('status').returns('active'),
        },
        {
          id: 'newsletter_id_1234_archive',
          attributes: {
            status: 'archived',
          },
          get: sinon.stub().withArgs('status').returns('archived'),
        },
      ];

      Member = {
        findOne: sinon.stub().resolves({
          get: sinon.stub().returns('member_id_123'),
          related: sinon.stub().withArgs('newsletters').returns({
            models: existingNewsletters,
          }),
          toJSON: sinon.stub().returns({}),
        }),
        edit: sinon.stub().resolves({
          id: 'member_id_123',
          get: (key) => (key === 'status' ? 'free' : 'test@example.com'),
          attributes: {},
          _previousAttributes: {},
          // The real _Member.edit resolves a bookshelf model; linkSubscription
          // loads relations off it when a subscription cancel flag changes
          load: sinon.stub().resolvesThis(),
          related: sinon.stub().returns({ models: [] }),
        }),
      };

      stripeAPIService = {
        configured: false,
      };

      MemberSubscribeEvent = {
        add: sinon.stub().resolves(),
      };
    });

    it('Does not create false archived newsletter events', async function () {
      const repo = buildRepo({
        Member,
        MemberProductEvent,
        productRepository,
        stripeAPIService,
        MemberSubscribeEventModel: MemberSubscribeEvent,
        OfferRedemption: mockOfferRedemption,
      });

      await repo.update(
        {
          email: 'test@email.com',
          newsletters: [
            {
              id: 'newsletter_id_123',
            },
            {
              id: 'newsletter_id_456',
            },
            {
              id: 'newsletter_id_new',
            },
            {
              id: 'newsletter_id_1234_archive',
            },
          ],
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.calledTwice(MemberSubscribeEvent.add);
    });
  });

  describe('upgrade payment', function () {
    const request = {
      email: 'member@example.com',
      subscription: {
        subscription_id: 'sub_existing',
        price: 'price_new',
        paymentBehavior: 'pending_if_incomplete',
      },
    };
    const old = {
      id: 'sub_existing',
      status: 'active',
      collection_method: 'charge_automatically',
      items: { data: [{ id: 'si_existing', price: { id: 'price_old' } }] },
    };
    const pending = (status) => ({
      ...old,
      pending_update: { subscription_items: [{ id: 'si_existing', price: { id: 'price_new' } }] },
      latest_invoice: { payment_intent: { status, client_secret: 'fixture_secret' } },
    });
    let repo;
    let stripe;
    let link;

    beforeEach(function () {
      stripe = {
        configured: true,
        getSubscription: sinon.stub().resolves(old),
        updateSubscriptionItemPrice: sinon.stub(),
        getPublicKey: sinon.stub().returns('pk_test_fixture'),
        removeCouponFromSubscription: sinon.stub(),
      };
      const model = {
        related: () => ({ query: () => ({ fetchOne: async () => ({ get: () => 'active' }) }) }),
      };
      repo = buildRepo({ stripeAPIService: stripe, Member: { findOne: async () => model } });
      link = sinon.stub(repo, 'linkSubscription').resolves();
    });

    it('returns the invoice action without writing the new plan or changing billing again', async function () {
      stripe.updateSubscriptionItemPrice.resolves(pending('requires_action'));
      assert.deepEqual(await repo.updateSubscription(request), {
        status: 'requires_action',
        clientSecret: 'fixture_secret',
        publicKey: 'pk_test_fixture',
        priceId: 'price_new',
      });
      sinon.assert.calledOnceWithExactly(
        stripe.updateSubscriptionItemPrice,
        'sub_existing',
        'si_existing',
        'price_new',
        { paymentBehavior: 'pending_if_incomplete' },
      );
      sinon.assert.notCalled(link);
      sinon.assert.notCalled(stripe.removeCouponFromSubscription);
    });

    it('returns the same action on retry without a new Stripe update', async function () {
      stripe.getSubscription.resolves(pending('requires_action'));
      assert.equal((await repo.updateSubscription(request)).clientSecret, 'fixture_secret');
      sinon.assert.notCalled(stripe.updateSubscriptionItemPrice);
    });

    it('does not start a separate trial conversion payment on the verification path', async function () {
      stripe.getSubscription.resolves({ ...old, status: 'trialing' });
      await assert.rejects(repo.updateSubscription(request), { statusCode: 409 });
      sinon.assert.notCalled(stripe.updateSubscriptionItemPrice);
      sinon.assert.notCalled(link);
    });

    it('does not replace a different pending upgrade', async function () {
      stripe.getSubscription.resolves(pending('requires_action'));
      await assert.rejects(
        repo.updateSubscription({
          ...request,
          subscription: { ...request.subscription, price: 'price_other' },
        }),
        { statusCode: 409 },
      );
      sinon.assert.notCalled(stripe.updateSubscriptionItemPrice);
    });

    it('does not expose a secret or link a declined payment', async function () {
      stripe.updateSubscriptionItemPrice.resolves(pending('requires_payment_method'));
      await assert.rejects(repo.updateSubscription(request), {
        statusCode: 402,
        message: 'The subscription payment did not complete.',
      });
      sinon.assert.notCalled(link);
    });

    it('links the updated plan when payment succeeds immediately', async function () {
      const applied = {
        ...old,
        items: { data: [{ id: 'si_existing', price: { id: 'price_new' } }] },
      };
      stripe.updateSubscriptionItemPrice.resolves(applied);
      assert.equal(await repo.updateSubscription(request), undefined);
      sinon.assert.calledOnce(link);
      assert.equal(link.firstCall.args[0].subscription, applied);
    });
  });

  describe('subscription methods with a missing member', function () {
    let repo;

    beforeEach(function () {
      Member.findOne = sinon.stub().resolves(null);
      repo = buildRepo({ stripeAPIService: { configured: true } });
    });

    const subscription = { id: 'sub_123', subscription_id: 'sub_123', customer: 'cus_123' };

    it('linkSubscription throws NotFoundError', async function () {
      await assert.rejects(
        repo.linkSubscription({ id: 'missing', subscription }, { transacting: {} }),
        errors.NotFoundError,
      );
    });

    it('getSubscription throws NotFoundError', async function () {
      await assert.rejects(
        repo.getSubscription({ email: 'missing@example.com', subscription }),
        errors.NotFoundError,
      );
    });

    it('cancelSubscription throws NotFoundError', async function () {
      await assert.rejects(
        repo.cancelSubscription({ id: 'missing', subscription }),
        errors.NotFoundError,
      );
    });

    it('updateSubscription throws NotFoundError', async function () {
      await assert.rejects(
        repo.updateSubscription({ email: 'missing@example.com', subscription }),
        errors.NotFoundError,
      );
    });
  });

  describe('linkSubscription', function () {
    let subscriptionData;
    let subscriptionCreatedNotifySpy;

    afterEach(function () {
      sinon.restore();
    });

    beforeEach(async function () {
      sinon.stub(MemberRepository.prototype, '_updateCurrentSubscription').resolves();
      subscriptionCreatedNotifySpy = sinon.spy();

      subscriptionData = {
        id: 'sub_123',
        customer: 'cus_123',
        status: 'active',
        items: {
          type: 'list',
          data: [
            {
              id: 'item_123',
              price: {
                id: 'price_123',
                product: 'product_123',
                active: true,
                nickname: 'Monthly',
                currency: 'usd',
                recurring: {
                  interval: 'month',
                },
                unit_amount: 500,
                type: 'recurring',
              },
            },
          ],
        },
        start_date: Date.now() / 1000,
        current_period_end: Date.now() / 1000 + 60 * 60 * 24 * 31,
        cancel_at_period_end: false,
      };

      Member = {
        findOne: sinon.stub().resolves({
          related: (relation) => {
            return {
              models: [],
              query: sinon.stub().returns({
                fetchOne: sinon.stub().resolves({}),
              }),
              toJSON: sinon.stub().returns(relation === 'products' ? [] : {}),
              fetch: sinon.stub().resolves({
                toJSON: sinon.stub().returns(relation === 'products' ? [] : {}),
                models: [],
              }),
            };
          },
          toJSON: sinon.stub().returns({}),
        }),
        edit: sinon.stub().resolves({
          id: 'member_id_123',
          get: (key) => (key === 'status' ? 'free' : 'test@example.com'),
          attributes: {},
          _previousAttributes: {},
          // The real _Member.edit resolves a bookshelf model; linkSubscription
          // loads relations off it when a subscription cancel flag changes
          load: sinon.stub().resolvesThis(),
          related: sinon.stub().returns({ models: [] }),
        }),
      };
      MemberPaidSubscriptionEvent = {
        add: sinon.stub().resolves(),
      };
      StripeCustomerSubscription = {
        add: sinon.stub().resolves({
          get: sinon.stub().returns(),
        }),
        edit: sinon.stub().resolves({
          get: sinon.stub().returns(),
        }),
      };
      MemberProductEvent = {
        add: sinon.stub().resolves({}),
      };

      stripeAPIService = {
        configured: true,
        getSubscription: sinon.stub().resolves(subscriptionData),
        getCustomer: sinon.stub().resolves({
          id: 'cus_123',
          invoice_settings: {
            default_payment_method: null,
          },
          subscriptions: { data: [] },
        }),
      };

      productRepository = {
        get: sinon.stub().resolves({
          get: sinon.stub().returns(),
          toJSON: sinon.stub().returns({}),
        }),
        update: sinon.stub().resolves({}),
      };

      offersAPI = {
        ensureOfferForStripeCoupon: sinon.stub().resolves({
          id: 'offer_new',
        }),
      };
    });

    describe('incomplete subscriptions', function () {
      let repo;
      let storedSubscription;
      let dispatch;

      const toModel = (attributes) => ({
        id: attributes.id,
        get: (key) => attributes[key],
      });

      beforeEach(function () {
        storedSubscription = null;
        StripeCustomerSubscription.add.callsFake(async (attributes) => {
          storedSubscription = { ...attributes, id: 'local_subscription_id' };
          return toModel(storedSubscription);
        });
        StripeCustomerSubscription.edit.callsFake(async (attributes) => {
          storedSubscription = { ...storedSubscription, ...attributes };
          return toModel(storedSubscription);
        });
        MemberPaidSubscriptionEvent.findOne = sinon.stub().callsFake(async () => {
          const created = MemberPaidSubscriptionEvent.add
            .getCalls()
            .find((call) => call.args[0].type === 'created');
          return created ? toModel(created.args[0]) : null;
        });
        repo = buildRepo();
        sinon
          .stub(repo, 'getSubscriptionByStripeID')
          .callsFake(async () => (storedSubscription ? toModel(storedSubscription) : null));
        dispatch = sinon.stub(repo, 'dispatchEvent');
        subscriptionData.metadata = {
          attribution_id: 'post_id',
          attribution_type: 'post',
          attribution_url: '/original-post/',
          referrer_source: 'Google',
          utm_campaign: 'summer',
        };
      });

      async function link(status) {
        subscriptionData.status = status;
        await repo.linkSubscription(
          { id: 'member_id', subscription: subscriptionData },
          { transacting: { executionPromise: Promise.resolve() } },
        );
      }

      function createdEvents() {
        return dispatch
          .getCalls()
          .map((call) => call.args[0])
          .filter((event) => event instanceof SubscriptionCreatedEvent);
      }

      for (const status of ['incomplete', 'incomplete_expired']) {
        it(`stores ${status} without paid activity or conversion events`, async function () {
          await link(status);

          assert.equal(storedSubscription.status, status);
          assert.equal(storedSubscription.mrr, 0);
          assert.equal(Member.edit.lastCall.args[0].status, 'free');
          sinon.assert.notCalled(MemberPaidSubscriptionEvent.add);
          assert.equal(createdEvents().length, 0);
        });
      }

      it('never counts an incomplete subscription that expires, including repeat deliveries', async function () {
        await link('incomplete');
        await link('incomplete');
        await link('incomplete_expired');
        await link('incomplete_expired');

        assert.equal(storedSubscription.status, 'incomplete_expired');
        sinon.assert.notCalled(MemberPaidSubscriptionEvent.add);
        assert.equal(createdEvents().length, 0);
      });

      for (const status of ['active', 'trialing', 'past_due', 'unpaid']) {
        it(`records a single attributed conversion when incomplete becomes ${status}`, async function () {
          await link('incomplete');
          await link(status);
          await link(status);

          sinon.assert.calledOnce(MemberPaidSubscriptionEvent.add);
          const activity = MemberPaidSubscriptionEvent.add.firstCall.args[0];
          assert.equal(activity.type, 'created');
          assert.equal(activity.from_plan, null);
          assert.equal(activity.mrr_delta, status === 'trialing' ? 0 : 500);
          assert.equal(createdEvents().length, 1);
          assert.equal(createdEvents()[0].data.subscriptionId, 'local_subscription_id');
          assert.deepEqual(createdEvents()[0].data.attribution, {
            id: 'post_id',
            url: '/original-post/',
            type: 'post',
            referrerSource: 'Google',
            referrerMedium: null,
            referrerUrl: null,
            utmSource: null,
            utmMedium: null,
            utmCampaign: 'summer',
            utmTerm: null,
            utmContent: null,
          });
          assert.equal(Member.edit.lastCall.args[0].status, 'paid');
        });
      }

      it('does not recreate a conversion already recorded before incomplete events were deferred', async function () {
        await link('incomplete');
        MemberPaidSubscriptionEvent.add.resetHistory();
        MemberPaidSubscriptionEvent.findOne.resolves(toModel({ type: 'created' }));

        await link('active');

        sinon.assert.calledOnce(MemberPaidSubscriptionEvent.add);
        assert.equal(MemberPaidSubscriptionEvent.add.firstCall.args[0].type, 'active');
        assert.equal(createdEvents().length, 0);
      });
    });

    it('dispatches paid subscription event', async function () {
      const repo = buildRepo({
        stripeAPIService,
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

      DomainEvents.subscribe(SubscriptionCreatedEvent, subscriptionCreatedNotifySpy);

      await repo.linkSubscription(
        {
          subscription: subscriptionData,
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.calledOnce(subscriptionCreatedNotifySpy);
      sinon.assert.notCalled(mockOfferRedemption.add);
    });

    it('records the offer redemption for a new member starting a subscription', async function () {
      // When a new member starts a paid subscription, the subscription is created with the offer ID
      const repo = buildRepo({
        stripeAPIService,
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        offersAPI,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      // No existing subscription
      sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

      DomainEvents.subscribe(SubscriptionCreatedEvent, subscriptionCreatedNotifySpy);

      await repo.linkSubscription(
        {
          id: 'member_id_123',
          subscription: subscriptionData,
          offerId: 'offer_123',
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.calledOnce(subscriptionCreatedNotifySpy);
      sinon.assert.calledWith(
        subscriptionCreatedNotifySpy,
        sinon.match((event) => {
          if (event.data.offerId === 'offer_123') {
            return true;
          }
          return false;
        }),
      );

      sinon.assert.called(mockOfferRedemption.add);
      sinon.assert.calledWith(mockOfferRedemption.add, sinon.match({ offer_id: 'offer_123' }));
    });

    it('records the offer redemption for an existing member upgrading to a paid subscription', async function () {
      // When an existing free member upgrades to a paid subscription, the subscription is first created _without_ the offer id
      // Then it is updated with the offer id after the checkout.completed webhook is received
      const repo = buildRepo({
        stripeAPIService,
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves({
        load: sinon.stub().resolvesThis(),
        get: sinon.stub().withArgs('offer_id').returns(null),
      });

      DomainEvents.subscribe(SubscriptionCreatedEvent, subscriptionCreatedNotifySpy);

      await repo.linkSubscription(
        {
          id: 'member_id_123',
          subscription: subscriptionData,
          offerId: 'offer_123',
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.notCalled(subscriptionCreatedNotifySpy);

      sinon.assert.called(mockOfferRedemption.add);
      sinon.assert.calledWith(mockOfferRedemption.add, sinon.match({ offer_id: 'offer_123' }));
    });

    it('creates an offer from a Stripe coupon', async function () {
      offersAPI = {
        ensureOfferForStripeCoupon: sinon.stub().resolves({ id: 'offer_new' }),
      };

      const productRepositoryWithTier = {
        get: sinon.stub().resolves({
          get: sinon.stub().callsFake((key) => {
            if (key === 'id') {
              return 'tier_1';
            }
            if (key === 'name') {
              return 'Tier One';
            }
            return null;
          }),
          toJSON: sinon.stub().returns({}),
        }),
        update: sinon.stub().resolves({}),
      };

      const stripeCoupon = {
        id: 'coupon_abc',
        percent_off: 20,
        duration: 'forever',
      };

      const repo = buildRepo({
        stripeAPIService: {
          ...stripeAPIService,
          getSubscription: sinon.stub().resolves({
            ...subscriptionData,
            discount: {
              coupon: stripeCoupon,
            },
          }),
        },
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository: productRepositoryWithTier,
        offersAPI,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

      const transacting = {
        executionPromise: Promise.resolve(),
      };

      await repo.linkSubscription(
        {
          id: 'member_id_123',
          subscription: { ...subscriptionData, discount: { coupon: { id: 'coupon_abc' } } },
        },
        {
          transacting,
          context: {},
        },
      );

      sinon.assert.calledOnce(offersAPI.ensureOfferForStripeCoupon);
      // Verify the coupon, cadence, tier, and options are passed correctly
      assert.deepEqual(offersAPI.ensureOfferForStripeCoupon.firstCall.args[0], stripeCoupon);
      assert.equal(offersAPI.ensureOfferForStripeCoupon.firstCall.args[1], 'month');
      assert.deepEqual(offersAPI.ensureOfferForStripeCoupon.firstCall.args[2], {
        id: 'tier_1',
        name: 'Tier One',
      });
      assert.equal(offersAPI.ensureOfferForStripeCoupon.firstCall.args[3].transacting, transacting);
      assert.equal(StripeCustomerSubscription.add.firstCall.args[0].offer_id, 'offer_new');
    });

    it('sets offer_id to null if Stripe coupon is known to be incompatible with Ghost offers', async function () {
      const invalidCouponError = new errors.ValidationError({
        message: 'Offer `duration` must be "once" or "forever" for the "yearly" cadence.',
        code: 'INVALID_YEARLY_DURATION',
      });

      offersAPI = {
        ensureOfferForStripeCoupon: sinon.stub().rejects(invalidCouponError),
      };

      const productRepositoryWithTier = {
        get: sinon.stub().resolves({
          get: sinon.stub().callsFake((key) => {
            if (key === 'id') {
              return 'tier_1';
            }
            if (key === 'name') {
              return 'Tier One';
            }
            return null;
          }),
          toJSON: sinon.stub().returns({}),
        }),
        update: sinon.stub().resolves({}),
      };

      const stripeCoupon = {
        id: 'coupon_invalid',
        percent_off: 20,
        duration: 'repeating',
        duration_in_months: 3,
      };

      const repo = buildRepo({
        stripeAPIService: {
          ...stripeAPIService,
          getSubscription: sinon.stub().resolves({
            ...subscriptionData,
            discount: {
              coupon: stripeCoupon,
            },
          }),
        },
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository: productRepositoryWithTier,
        offersAPI,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

      const transacting = {
        executionPromise: Promise.resolve(),
      };

      // Should not throw despite the offer validation failure
      await repo.linkSubscription(
        {
          id: 'member_id_123',
          subscription: { ...subscriptionData, discount: { coupon: { id: 'coupon_invalid' } } },
        },
        {
          transacting,
          context: {},
        },
      );

      // Verify ensureOfferForStripeCoupon was called
      sinon.assert.calledOnce(offersAPI.ensureOfferForStripeCoupon);

      // Verify subscription was still created, but without an offer_id
      sinon.assert.calledOnce(StripeCustomerSubscription.add);
      assert.equal(StripeCustomerSubscription.add.firstCall.args[0].offer_id, null);
    });

    it('throws other validation errors from ensureOfferForStripeCoupon', async function () {
      const otherValidationError = new errors.ValidationError({
        message: 'Some other validation error',
      });

      offersAPI = {
        ensureOfferForStripeCoupon: sinon.stub().rejects(otherValidationError),
      };

      const productRepositoryWithTier = {
        get: sinon.stub().resolves({
          get: sinon.stub().callsFake((key) => {
            if (key === 'id') {
              return 'tier_1';
            }
            if (key === 'name') {
              return 'Tier One';
            }
            return null;
          }),
          toJSON: sinon.stub().returns({}),
        }),
        update: sinon.stub().resolves({}),
      };

      const stripeCoupon = {
        id: 'coupon_abc',
        percent_off: 20,
        duration: 'forever',
      };

      const repo = buildRepo({
        stripeAPIService: {
          ...stripeAPIService,
          getSubscription: sinon.stub().resolves({
            ...subscriptionData,
            discount: {
              coupon: stripeCoupon,
            },
          }),
        },
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository: productRepositoryWithTier,
        offersAPI,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

      const transacting = {
        executionPromise: Promise.resolve(),
      };

      // Should throw because it's not the INVALID_YEARLY_DURATION error
      await assert.rejects(
        repo.linkSubscription(
          {
            id: 'member_id_123',
            subscription: { ...subscriptionData, discount: { coupon: { id: 'coupon_abc' } } },
          },
          {
            transacting,
            context: {},
          },
        ),
        (err) => {
          assert.equal(err.message, 'Some other validation error');
          return true;
        },
      );

      // Verify ensureOfferForStripeCoupon was called
      sinon.assert.calledOnce(offersAPI.ensureOfferForStripeCoupon);

      // Verify subscription was NOT created because the error was rethrown
      sinon.assert.notCalled(StripeCustomerSubscription.add);
    });

    it('persists discount_start and discount_end for a new subscription', async function () {
      const discountStart = 1768940436;
      const discountEnd = 1784578836;

      const subscriptionWithDiscount = {
        ...subscriptionData,
        discount: {
          id: 'di_1SrlPkB8iNXqDnZRX03bQHnQ',
          coupon: {
            id: 'H4H47PbG',
            percent_off: 20,
            duration: 'repeating',
            duration_in_months: 6,
          },
          start: discountStart,
          end: discountEnd,
        },
      };

      const repo = buildRepo({
        stripeAPIService: {
          ...stripeAPIService,
          getSubscription: sinon.stub().resolves(subscriptionWithDiscount),
        },
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        offersAPI,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      // No existing subscription
      sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

      await repo.linkSubscription(
        {
          subscription: subscriptionWithDiscount,
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      // Verify discount_start and discount_end are set correctly
      sinon.assert.calledOnce(StripeCustomerSubscription.add);
      const addedSubscriptionData = StripeCustomerSubscription.add.firstCall.args[0];

      assert.ok(addedSubscriptionData.discount_start instanceof Date);
      assert.ok(addedSubscriptionData.discount_end instanceof Date);
      assert.equal(addedSubscriptionData.discount_start.getTime(), discountStart * 1000);
      assert.equal(addedSubscriptionData.discount_end.getTime(), discountEnd * 1000);
    });

    it('persists discount_start and discount_end for an existing subscription', async function () {
      const discountStart = 1768940436;
      const discountEnd = 1784578836;

      const subscriptionWithDiscount = {
        ...subscriptionData,
        discount: {
          id: 'di_1SrlPkB8iNXqDnZRX03bQHnQ',
          coupon: {
            id: 'H4H47PbG',
            percent_off: 20,
            duration: 'repeating',
            duration_in_months: 6,
          },
          start: discountStart,
          end: discountEnd,
        },
      };

      const repo = buildRepo({
        stripeAPIService: {
          ...stripeAPIService,
          getSubscription: sinon.stub().resolves(subscriptionWithDiscount),
        },
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        offersAPI,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      // Existing subscription
      sinon.stub(repo, 'getSubscriptionByStripeID').resolves({
        load: sinon.stub().resolvesThis(),
        get: sinon.stub().withArgs('offer_id').returns(null),
      });

      await repo.linkSubscription(
        {
          subscription: subscriptionWithDiscount,
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      // Verify edit was called (not add) since subscription exists
      sinon.assert.notCalled(StripeCustomerSubscription.add);
      sinon.assert.calledOnce(StripeCustomerSubscription.edit);

      const editedSubscriptionData = StripeCustomerSubscription.edit.firstCall.args[0];

      assert.ok(editedSubscriptionData.discount_start instanceof Date);
      assert.ok(editedSubscriptionData.discount_end instanceof Date);
      assert.equal(editedSubscriptionData.discount_start.getTime(), discountStart * 1000);
      assert.equal(editedSubscriptionData.discount_end.getTime(), discountEnd * 1000);
    });

    it('nullifies discount_start and discount_end when discount is removed from Stripe subscription', async function () {
      const repo = buildRepo({
        stripeAPIService,
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

      const subscriptionWithNoDiscount = {
        ...subscriptionData,
        discount: null,
      };

      await repo.linkSubscription(
        {
          subscription: subscriptionWithNoDiscount,
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.calledOnce(StripeCustomerSubscription.add);
      const addedSubscriptionData = StripeCustomerSubscription.add.firstCall.args[0];

      assert.equal(addedSubscriptionData.discount_start, null);
      assert.equal(addedSubscriptionData.discount_end, null);
    });

    it('falls back to customer default payment method when subscription has none', async function () {
      const repo = buildRepo({
        stripeAPIService: {
          ...stripeAPIService,
          getSubscription: sinon.stub().resolves({
            ...subscriptionData,
            default_payment_method: null,
          }),
          getCustomer: sinon.stub().resolves({
            id: 'cus_123',
            invoice_settings: {
              default_payment_method: 'pm_customer_default',
            },
            subscriptions: { data: [] },
          }),
          getCardPaymentMethod: sinon.stub().resolves({
            id: 'pm_customer_default',
            type: 'card',
            card: {
              last4: '8888',
            },
          }),
        },
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

      await repo.linkSubscription(
        {
          subscription: subscriptionData,
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.calledOnce(StripeCustomerSubscription.add);
      const addedData = StripeCustomerSubscription.add.firstCall.args[0];
      assert.equal(addedData.default_payment_card_last4, '8888');
    });

    it('sets card last4 to null when neither subscription nor customer has a default payment method', async function () {
      const repo = buildRepo({
        stripeAPIService: {
          ...stripeAPIService,
          getSubscription: sinon.stub().resolves({
            ...subscriptionData,
            default_payment_method: null,
          }),
          getCustomer: sinon.stub().resolves({
            id: 'cus_123',
            invoice_settings: {
              default_payment_method: null,
            },
            subscriptions: { data: [] },
          }),
        },
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

      await repo.linkSubscription(
        {
          subscription: subscriptionData,
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.calledOnce(StripeCustomerSubscription.add);
      const addedData = StripeCustomerSubscription.add.firstCall.args[0];
      assert.equal(addedData.default_payment_card_last4, null);
    });

    it('uses subscription default payment method when available', async function () {
      const repo = buildRepo({
        stripeAPIService: {
          ...stripeAPIService,
          getSubscription: sinon.stub().resolves({
            ...subscriptionData,
            default_payment_method: 'pm_sub_default',
          }),
          getCardPaymentMethod: sinon.stub().resolves({
            id: 'pm_sub_default',
            type: 'card',
            card: {
              last4: '4242',
            },
          }),
        },
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

      await repo.linkSubscription(
        {
          subscription: subscriptionData,
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.calledOnce(StripeCustomerSubscription.add);
      const addedData = StripeCustomerSubscription.add.firstCall.args[0];
      assert.equal(addedData.default_payment_card_last4, '4242');
    });

    it('handles expanded customer object on subscription when falling back', async function () {
      const repo = buildRepo({
        stripeAPIService: {
          ...stripeAPIService,
          getSubscription: sinon.stub().resolves({
            ...subscriptionData,
            customer: { id: 'cus_123', object: 'customer' },
            default_payment_method: null,
          }),
          getCustomer: sinon.stub().resolves({
            id: 'cus_123',
            invoice_settings: {
              default_payment_method: { id: 'pm_expanded', type: 'card', card: { last4: '1234' } },
            },
            subscriptions: { data: [] },
          }),
          getCardPaymentMethod: sinon.stub().resolves({
            id: 'pm_expanded',
            type: 'card',
            card: {
              last4: '1234',
            },
          }),
        },
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

      await repo.linkSubscription(
        {
          subscription: { ...subscriptionData, customer: { id: 'cus_123', object: 'customer' } },
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.calledOnce(StripeCustomerSubscription.add);
      const addedData = StripeCustomerSubscription.add.firstCall.args[0];
      assert.equal(addedData.default_payment_card_last4, '1234');
    });

    it('handles discounts with no end date (e.g. forever discounts)', async function () {
      const discountStart = 1768940436;

      const subscriptionWithForeverDiscount = {
        ...subscriptionData,
        discount: {
          id: 'di_forever',
          coupon: {
            id: 'forever_coupon',
            percent_off: 20,
            duration: 'forever',
          },
          start: discountStart,
          end: null,
        },
      };

      const repo = buildRepo({
        stripeAPIService: {
          ...stripeAPIService,
          getSubscription: sinon.stub().resolves(subscriptionWithForeverDiscount),
        },
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        offersAPI,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

      await repo.linkSubscription(
        {
          subscription: subscriptionWithForeverDiscount,
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.calledOnce(StripeCustomerSubscription.add);
      const addedSubscriptionData = StripeCustomerSubscription.add.firstCall.args[0];

      assert.ok(addedSubscriptionData.discount_start instanceof Date);
      assert.equal(addedSubscriptionData.discount_start.getTime(), discountStart * 1000);
      assert.equal(addedSubscriptionData.discount_end, null);
    });

    it('clears offer_id when existing subscription has no active trial and no Stripe discount', async function () {
      // Subscription has an old offer_id but the Stripe discount has expired (no discount in webhook data)
      // and there is no active trial — offer_id should be cleared (not preserved)
      const repo = buildRepo({
        stripeAPIService,
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves({
        load: sinon.stub().resolvesThis(),
        id: 'sub_db_id',
        get: sinon.stub().callsFake((key) => {
          if (key === 'offer_id') {
            return 'old_offer_123';
          }
          if (key === 'trial_end_at') {
            return null;
          }
          return null;
        }),
      });

      await repo.linkSubscription(
        {
          subscription: subscriptionData, // no discount, so offer_id resolves to null
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.calledOnce(StripeCustomerSubscription.edit);
      const editedData = StripeCustomerSubscription.edit.firstCall.args[0];

      // offer_id should NOT have been deleted — it should be null (clearing the stale value)
      assert.ok('offer_id' in editedData, 'offer_id should be present in the update data');
      assert.equal(editedData.offer_id, null);
    });

    it('preserves offer_id when existing subscription has an active trial', async function () {
      // Trial offers don't create Stripe discounts, so offer_id can't be resolved from Stripe.
      // When the trial is active, offer_id should be preserved (not cleared).
      const futureTrialEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days from now

      const repo = buildRepo({
        stripeAPIService,
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves({
        load: sinon.stub().resolvesThis(),
        id: 'sub_db_id',
        get: sinon.stub().callsFake((key) => {
          if (key === 'offer_id') {
            return 'trial_offer_123';
          }
          return null;
        }),
      });

      stripeAPIService.getSubscription.resolves({
        ...subscriptionData,
        trial_start: Date.now() / 1000 - 7 * 24 * 60 * 60,
        trial_end: futureTrialEnd.getTime() / 1000,
      });

      await repo.linkSubscription(
        {
          subscription: subscriptionData, // no discount, so offer_id resolves to null
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.calledOnce(StripeCustomerSubscription.edit);
      const editedData = StripeCustomerSubscription.edit.firstCall.args[0];

      // offer_id should have been deleted from the update data (preserving the existing value)
      assert.ok(
        !('offer_id' in editedData),
        'offer_id should be deleted from update data to preserve existing value',
      );
    });

    it('clears offer_id when existing subscription has an expired trial', async function () {
      // Trial is over — offer_id should be allowed to clear
      const pastTrialEnd = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000); // 30 days ago

      const repo = buildRepo({
        stripeAPIService,
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves({
        load: sinon.stub().resolvesThis(),
        id: 'sub_db_id',
        get: sinon.stub().callsFake((key) => {
          if (key === 'offer_id') {
            return 'trial_offer_123';
          }
          return null;
        }),
      });

      stripeAPIService.getSubscription.resolves({
        ...subscriptionData,
        trial_start: pastTrialEnd.getTime() / 1000 - 7 * 24 * 60 * 60,
        trial_end: pastTrialEnd.getTime() / 1000,
      });

      await repo.linkSubscription(
        {
          subscription: subscriptionData, // no discount
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.calledOnce(StripeCustomerSubscription.edit);
      const editedData = StripeCustomerSubscription.edit.firstCall.args[0];

      // offer_id should NOT have been deleted — it should be null (clearing the stale value)
      assert.ok('offer_id' in editedData, 'offer_id should be present in the update data');
      assert.equal(editedData.offer_id, null);
    });

    it('records an offer redemption when offer_id changes from one offer to another', async function () {
      // A retention offer replaces an expired signup offer (old → new)
      // The event timestamp should use the Stripe discount start time, not the subscription created_at
      const discountStartUnix = Math.floor(Date.now() / 1000) - 60; // 1 minute ago
      const subscriptionWithDiscount = {
        ...subscriptionData,
        discount: {
          coupon: {
            id: 'coupon_retention',
            percent_off: 20,
            duration: 'once',
          },
          start: discountStartUnix,
          end: null,
        },
      };

      const repo = buildRepo({
        stripeAPIService: {
          ...stripeAPIService,
          getSubscription: sinon.stub().resolves(subscriptionWithDiscount),
        },
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        offersAPI,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves({
        load: sinon.stub().resolvesThis(),
        id: 'sub_db_id',
        get: sinon.stub().callsFake((key) => {
          if (key === 'offer_id') {
            return 'old_offer_123';
          }
          if (key === 'trial_end_at') {
            return null;
          }
          return null;
        }),
      });

      await repo.linkSubscription(
        {
          id: 'member_id_123',
          subscription: subscriptionWithDiscount,
          offerId: 'new_retention_offer_456',
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.called(mockOfferRedemption.add);
      sinon.assert.calledWith(
        mockOfferRedemption.add,
        sinon.match({ offer_id: 'new_retention_offer_456' }),
      );

      // Timestamp should be the discount start, not the subscription created_at
      const redemption = mockOfferRedemption.add.firstCall.args[0];

      assert.equal(redemption.created_at.getTime(), discountStartUnix * 1000);
    });

    it('records an offer redemption with created_at timestamp when no Stripe discount is present', async function () {
      // Trial offers don't have Stripe discounts — timestamp falls back to created_at
      const subCreatedAt = new Date('2025-06-15T00:00:00Z');

      const repo = buildRepo({
        stripeAPIService,
        StripeCustomerSubscription: {
          ...StripeCustomerSubscription,
          edit: sinon.stub().resolves({
            id: 'sub_db_id',
            get: sinon.stub().callsFake((key) => {
              if (key === 'created_at') {
                return subCreatedAt;
              }
              return null;
            }),
          }),
        },
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves({
        load: sinon.stub().resolvesThis(),
        id: 'sub_db_id',
        get: sinon.stub().callsFake((key) => {
          if (key === 'offer_id') {
            return null;
          }
          if (key === 'trial_end_at') {
            return null;
          }
          return null;
        }),
      });

      await repo.linkSubscription(
        {
          id: 'member_id_123',
          subscription: subscriptionData,
          offerId: 'trial_offer_789',
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.called(mockOfferRedemption.add);

      const redemption = mockOfferRedemption.add.firstCall.args[0];

      assert.equal(redemption.offer_id, 'trial_offer_789');
      assert.equal(redemption.created_at.getTime(), subCreatedAt.getTime());
    });

    it('overwrites offer_id when new offer arrives via Stripe even with an active trial', async function () {
      // A subscription has an active trial AND a new discount arrives from Stripe
      // The new offer should overwrite the existing one (the trial guard only applies when offer_id is null)
      const futureTrialEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

      const subscriptionWithDiscount = {
        ...subscriptionData,
        trial_start: Date.now() / 1000 - 7 * 24 * 60 * 60,
        trial_end: futureTrialEnd.getTime() / 1000,
        discount: {
          coupon: {
            id: 'coupon_new',
            percent_off: 15,
            duration: 'forever',
          },
          start: Date.now() / 1000,
          end: null,
        },
      };

      const repo = buildRepo({
        stripeAPIService: {
          ...stripeAPIService,
          getSubscription: sinon.stub().resolves(subscriptionWithDiscount),
        },
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        offersAPI,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves({
        load: sinon.stub().resolvesThis(),
        id: 'sub_db_id',
        get: sinon.stub().callsFake((key) => {
          if (key === 'offer_id') {
            return 'old_trial_offer';
          }
          if (key === 'trial_end_at') {
            return futureTrialEnd;
          }
          return null;
        }),
      });

      await repo.linkSubscription(
        {
          subscription: subscriptionWithDiscount,
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.calledOnce(StripeCustomerSubscription.edit);
      const editedData = StripeCustomerSubscription.edit.firstCall.args[0];

      // New offer should overwrite — offer_id should be present and set to the new offer
      assert.ok('offer_id' in editedData, 'offer_id should be present in the update data');
      assert.equal(editedData.offer_id, 'offer_new'); // from offersAPI.ensureOfferForStripeCoupon stub

      // Should record a redemption for the new offer
      sinon.assert.called(mockOfferRedemption.add);
      sinon.assert.calledWith(mockOfferRedemption.add, sinon.match({ offer_id: 'offer_new' }));
    });

    it('does not record an offer redemption when offer_id stays the same', async function () {
      // Same offer synced again via webhook — no new event
      const subscriptionWithDiscount = {
        ...subscriptionData,
        discount: {
          coupon: {
            id: 'coupon_abc',
            percent_off: 20,
            duration: 'forever',
          },
          start: Date.now() / 1000,
          end: null,
        },
      };

      const repo = buildRepo({
        stripeAPIService: {
          ...stripeAPIService,
          getSubscription: sinon.stub().resolves(subscriptionWithDiscount),
        },
        StripeCustomerSubscription,
        MemberPaidSubscriptionEvent,
        MemberProductEvent,
        productRepository,
        offersAPI,
        Member,
        OfferRedemption: mockOfferRedemption,
      });

      sinon.stub(repo, 'getSubscriptionByStripeID').resolves({
        load: sinon.stub().resolvesThis(),
        id: 'sub_db_id',
        get: sinon.stub().callsFake((key) => {
          if (key === 'offer_id') {
            return 'offer_new'; // same as what ensureOfferForStripeCoupon returns
          }
          if (key === 'trial_end_at') {
            return null;
          }
          return null;
        }),
      });

      await repo.linkSubscription(
        {
          subscription: subscriptionWithDiscount,
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.notCalled(mockOfferRedemption.add);
    });
  });

  describe('notifyMembershipStartedAutomation', function () {
    const buildSignupMember = (products) => {
      const fetch = sinon.stub().resolves({ models: products });
      return {
        id: 'member_id_123',
        get: sinon.stub().withArgs('email').returns('test@example.com'),
        // Deliberately stale to ensure that the latest tiers are fetched.
        related: sinon
          .stub()
          .withArgs('products')
          .returns({ models: [{ id: 'old-tier' }], fetch }),
      };
    };

    it('notifies the automations system with paid tiers', async function () {
      const member = buildSignupMember([{ id: 'bronze' }]);
      const repo = buildRepo();
      await repo.notifyMembershipStartedAutomation({
        member,
        memberStatus: 'paid',
        bookshelfOptions: {},
      });
      sinon.assert.calledOnceWithExactly(automationsApi.notify, {
        eventName: 'membership_started',
        source: 'member',
        memberId: 'member_id_123',
        memberStatus: 'paid',
        previousMemberStatus: null,
        memberTierIds: ['bronze'],
      });
    });

    it.each([
      ['admin', { user: 'admin' }],
      ['API', { api_key: true }],
      ['import', { import: true }],
      ['importer', { importer: true }],
      ['system', { internal: true }],
    ])(
      'does not send a welcome email for a member created by %s',
      async function (_source, context) {
        const repo = buildRepo();
        const member = { id: 'member', get: () => 'member@example.com' };
        await repo.notifyMembershipStartedAutomation({
          member,
          memberStatus: 'free',
          bookshelfOptions: { context },
        });
        sinon.assert.notCalled(WelcomeEmailAutomationRun.add);
      },
    );

    it('does not send another welcome email when a gifted member becomes paid', async function () {
      const member = buildSignupMember([{ id: 'bronze' }]);
      const repo = buildRepo();
      await repo.notifyMembershipStartedAutomation({
        member,
        memberStatus: 'paid',
        previousMemberStatus: 'gift',
        bookshelfOptions: {},
      });
      sinon.assert.notCalled(WelcomeEmailAutomationRun.add);
    });
  });

  describe('automations when members change paid tiers', function () {
    const member = (status) => ({
      id: 'member',
      get: (key) => (key === 'status' ? status : 'member@example.com'),
    });

    it.each(['paid', 'gift'])(
      'notifies the automations system when %s memberships become free',
      async function (previousStatus) {
        const repo = buildRepo();
        await repo.notifyPaidSubscriptionChangedAutomation({
          member: member('free'),
          previousStatus,
          previousTierIds: ['basic'],
          tierIds: [],
          options: {},
        });
        sinon.assert.calledOnceWithExactly(automationsApi.notify, {
          eventName: 'paid_subscription_changed',
          source: 'member',
          previousMemberStatus: previousStatus,
          memberId: 'member',
          memberStatus: 'free',
          memberTierIds: [],
          previousMemberTierIds: ['basic'],
        });
      },
    );

    it.each([
      ['paid', 'paid', ['basic'], {}, 'member'],
      ['comped', 'free', [], {}, 'member'],
      ['paid', 'comped', [], {}, 'member'],
      ['paid', 'free', [], { user: 'admin' }, 'admin'],
    ])(
      'notifies the automations system when %s memberships become %s',
      async function (previousStatus, status, tierIds, context, source) {
        const repo = buildRepo();
        await repo.notifyPaidSubscriptionChangedAutomation({
          member: member(status),
          previousStatus,
          previousTierIds: ['basic'],
          tierIds,
          options: { context },
        });
        sinon.assert.calledOnceWithExactly(automationsApi.notify, {
          eventName: 'paid_subscription_changed',
          source,
          previousMemberStatus: previousStatus,
          memberId: 'member',
          memberStatus: status,
          memberTierIds: tierIds,
          previousMemberTierIds: ['basic'],
        });
      },
    );
  });

  describe('create - automation integration', function () {
    it.each([
      ['member', {}],
      ['admin', { user: true }],
      ['api', { api_key: true }],
      ['import', { import: true }],
      ['import', { importer: true }],
      ['system', { internal: true }],
    ])(
      'notifies the automations system about free signup with the %s source',
      async function (source, context) {
        const repo = buildRepo();
        await repo.create({ email: 'test@example.com' }, { context });
        sinon.assert.calledOnceWithExactly(automationsApi.notify, {
          eventName: 'membership_started',
          source,
          memberId: 'member_id_123',
          memberStatus: 'free',
          previousMemberStatus: null,
          memberTierIds: [],
        });
      },
    );

    describe('legacy automations', function () {
      it('creates automation run for free member signup (free welcome email)', async function () {
        const repo = buildRepo({
          Member,
          WelcomeEmailAutomationRun,
          MemberStatusEvent,
          MemberSubscribeEventModel: MemberSubscribeEvent,
          newslettersService,
          Automation,
          OfferRedemption: mockOfferRedemption,
        });

        await repo.create({ email: 'test@example.com', name: 'Test Member' }, {});

        sinon.assert.calledOnce(WelcomeEmailAutomationRun.add);
        const runCall = WelcomeEmailAutomationRun.add.firstCall.args[0];
        assert.equal(runCall.welcome_email_automation_id, 'automation_id_free');
        assert.equal(runCall.member_id, 'member_id_123');
        assert.equal(runCall.next_welcome_email_automated_email_id, 'automated_email_id_free');
        assert.ok(runCall.ready_at);
        assert.equal(runCall.step_started_at, null);
        assert.equal(runCall.step_attempts, 0);
        assert.equal(runCall.exit_reason, null);
      });

      it('does NOT create automation run when the automations labs flag is enabled', async function () {
        labsIsSet.withArgs('automations').returns(true);

        const repo = buildRepo({
          Member,
          WelcomeEmailAutomationRun,
          MemberStatusEvent,
          MemberSubscribeEventModel: MemberSubscribeEvent,
          newslettersService,
          Automation,
          OfferRedemption: mockOfferRedemption,
        });

        await repo.create({ email: 'test@example.com', name: 'Test Member' }, {});

        sinon.assert.calledOnceWithExactly(automationsApi.notify, {
          eventName: 'membership_started',
          source: 'member',
          memberId: 'member_id_123',
          memberStatus: 'free',
          previousMemberStatus: null,
          memberTierIds: [],
        });
        sinon.assert.notCalled(WelcomeEmailAutomationRun.add);
        sinon.assert.notCalled(Automation.findOne);
      });

      it('does not create automation run for disallowed sources', async function () {
        const repo = buildRepo({
          Member,
          WelcomeEmailAutomationRun,
          MemberStatusEvent,
          MemberSubscribeEventModel: MemberSubscribeEvent,
          newslettersService,
          Automation,
          OfferRedemption: mockOfferRedemption,
        });

        const disallowedSources = [
          { name: 'import', context: { import: true } },
          { name: 'admin', context: { user: true } },
          { name: 'api', context: { api_key: true } },
        ];

        for (const source of disallowedSources) {
          WelcomeEmailAutomationRun.add.resetHistory();
          await repo.create(
            { email: 'test@example.com', name: 'Test Member' },
            { context: source.context },
          );
          sinon.assert.notCalled(WelcomeEmailAutomationRun.add);
        }
      });

      it('passes transaction to automation run creation', async function () {
        const repo = buildRepo({
          Member,
          WelcomeEmailAutomationRun,
          MemberStatusEvent,
          MemberSubscribeEventModel: MemberSubscribeEvent,
          newslettersService,
          Automation,
          OfferRedemption: mockOfferRedemption,
        });

        await repo.create({ email: 'test@example.com', name: 'Test Member' }, {});

        const runOptions = WelcomeEmailAutomationRun.add.firstCall.args[1];
        assert.ok(runOptions.transacting);
      });

      it('does NOT create automation run when welcome email is inactive', async function () {
        Automation.findOne.resolves({
          get: sinon.stub().callsFake((key) => {
            const data = { status: 'inactive' };
            return data[key];
          }),
          related: sinon.stub().callsFake((relation) => {
            assert.equal(relation, 'welcomeEmailAutomatedEmail');
            return {
              get: sinon.stub().callsFake((key) => {
                const data = { lexical: '{"root":{}}' };
                return data[key];
              }),
            };
          }),
        });

        const repo = buildRepo({
          Member,
          WelcomeEmailAutomationRun,
          MemberStatusEvent,
          MemberSubscribeEventModel: MemberSubscribeEvent,
          newslettersService,
          Automation,
          OfferRedemption: mockOfferRedemption,
        });

        await repo.create({ email: 'test@example.com', name: 'Test Member' }, {});

        sinon.assert.notCalled(WelcomeEmailAutomationRun.add);
      });

      it('does NOT create automation run when member is signing up for a paid subscription (stripeCustomer is present)', async function () {
        const repo = buildRepo({
          Member,
          WelcomeEmailAutomationRun,
          MemberStatusEvent,
          MemberSubscribeEventModel: MemberSubscribeEvent,
          newslettersService,
          Automation,
          OfferRedemption: mockOfferRedemption,
        });

        // Stub linkSubscription to avoid needing all the stripe-related mocks
        sinon.stub(repo, 'linkSubscription').resolves();
        sinon.stub(repo, 'upsertCustomer').resolves();

        // Create a member with a stripeCustomer (i.e., signing up for paid subscription)
        await repo.create(
          {
            email: 'test@example.com',
            name: 'Test Member',
            stripeCustomer: {
              id: 'cus_123',
              name: 'Test Member',
              email: 'test@example.com',
              subscriptions: {
                data: [
                  {
                    id: 'sub_123',
                    customer: 'cus_123',
                    status: 'active',
                  },
                ],
              },
            },
          },
          {},
        );

        // The free welcome email should NOT be sent when stripeCustomer is present
        sinon.assert.notCalled(WelcomeEmailAutomationRun.add);
        sinon.assert.notCalled(Automation.findOne);
        sinon.assert.notCalled(Member.transaction);
      });
    });
  });

  describe('linkSubscription - automation integration', function () {
    let subscriptionData;

    afterEach(function () {
      sinon.restore();
    });

    beforeEach(function () {
      sinon.stub(MemberRepository.prototype, '_updateCurrentSubscription').resolves();
      subscriptionData = {
        id: 'sub_123',
        customer: 'cus_123',
        status: 'active',
        items: {
          type: 'list',
          data: [
            {
              id: 'item_123',
              price: {
                id: 'price_123',
                product: 'product_123',
                active: true,
                nickname: 'Monthly',
                currency: 'usd',
                recurring: {
                  interval: 'month',
                },
                unit_amount: 500,
                type: 'recurring',
              },
            },
          ],
        },
        start_date: Date.now() / 1000,
        current_period_end: Date.now() / 1000 + 60 * 60 * 24 * 31,
        cancel_at_period_end: false,
      };

      Member = {
        findOne: sinon.stub().resolves({
          id: 'member_id_123',
          get: sinon.stub().callsFake((key) => {
            const data = {
              email: 'test@example.com',
              name: 'Test Member',
            };
            return data[key];
          }),
          related: (relation) => {
            return {
              models: [],
              query: sinon.stub().returns({
                fetchOne: sinon.stub().resolves({}),
              }),
              toJSON: sinon.stub().returns(relation === 'products' ? [] : {}),
              fetch: sinon.stub().resolves({
                toJSON: sinon.stub().returns(relation === 'products' ? [] : {}),
                models: [],
              }),
            };
          },
          toJSON: sinon.stub().returns({}),
        }),
        edit: sinon.stub().resolves({
          id: 'member_id_123',
          get: (key) => (key === 'status' ? 'free' : 'test@example.com'),
          attributes: {},
          _previousAttributes: {},
          // The real _Member.edit resolves a bookshelf model; linkSubscription
          // loads relations off it when a subscription cancel flag changes
          load: sinon.stub().resolvesThis(),
          related: sinon.stub().returns({ models: [] }),
        }),
      };

      WelcomeEmailAutomationRun = {
        add: sinon.stub().resolves(),
      };

      MemberPaidSubscriptionEvent = {
        add: sinon.stub().resolves(),
      };

      StripeCustomerSubscription = {
        add: sinon.stub().resolves({
          id: 'stripe_sub_id_123',
          get: sinon.stub().callsFake((key) => {
            const data = {
              created_at: new Date(),
              status: 'active',
              cancel_at_period_end: false,
            };
            return data[key];
          }),
        }),
        edit: sinon.stub().resolves({
          id: 'stripe_sub_id_123',
          get: sinon.stub().callsFake((key) => {
            const data = {
              created_at: new Date(),
              status: 'active',
              cancel_at_period_end: false,
            };
            return data[key];
          }),
        }),
      };

      MemberProductEvent = {
        add: sinon.stub().resolves({}),
      };

      MemberStatusEvent = {
        add: sinon.stub().resolves(),
      };

      stripeAPIService = {
        configured: true,
        getSubscription: sinon.stub().resolves(subscriptionData),
        getCustomer: sinon.stub().resolves({
          id: 'cus_123',
          invoice_settings: {
            default_payment_method: null,
          },
          subscriptions: { data: [] },
        }),
      };

      productRepository = {
        get: sinon.stub().resolves({
          get: sinon.stub().returns(),
          toJSON: sinon.stub().returns({}),
        }),
        update: sinon.stub().resolves({}),
      };

      Automation = {
        findOne: sinon.stub().resolves({
          id: 'automation_id_paid',
          get: sinon.stub().callsFake((key) => {
            const data = { status: 'active' };
            return data[key];
          }),
          related: sinon.stub().callsFake((relation) => {
            assert.equal(relation, 'welcomeEmailAutomatedEmail');
            return {
              id: 'automated_email_id_paid',
              get: sinon.stub().callsFake((key) => {
                const data = { lexical: '{"root":{}}' };
                return data[key];
              }),
            };
          }),
        }),
      };
    });

    afterEach(function () {
      sinon.restore();
    });

    it('notifies the automations system about paid signup', async function () {
      Member.edit.resolves({
        attributes: { status: 'paid' },
        _previousAttributes: { status: 'free' },
        get: sinon.stub().callsFake((key) => {
          const data = { status: 'paid' };
          return data[key];
        }),
      });

      const repo = buildRepo();
      sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

      await repo.linkSubscription(
        {
          id: 'member_id_123',
          subscription: subscriptionData,
        },
        {
          transacting: {
            executionPromise: Promise.resolve(),
          },
          context: {},
        },
      );

      sinon.assert.calledWithExactly(automationsApi.notify, {
        eventName: 'membership_started',
        source: 'member',
        memberId: 'member_id_123',
        memberStatus: 'paid',
        previousMemberStatus: 'free',
        memberTierIds: [],
      });
    });

    it('notifies the automations system when an admin upgrades a free member to paid', async function () {
      Member.edit.resolves({
        id: 'member_id_123',
        attributes: { status: 'paid' },
        _previousAttributes: { status: 'free' },
        get: (key) => (key === 'status' ? 'paid' : 'test@example.com'),
      });
      const repo = buildRepo();
      sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

      await repo.linkSubscription(
        { id: 'member_id_123', subscription: subscriptionData },
        { context: { user: 'admin' }, transacting: { executionPromise: Promise.resolve() } },
      );

      sinon.assert.calledWithExactly(automationsApi.notify, {
        eventName: 'membership_started',
        source: 'admin',
        memberId: 'member_id_123',
        memberStatus: 'paid',
        previousMemberStatus: 'free',
        memberTierIds: [],
      });
    });

    it('does not report a tier upgrade when saving the new tier fails', async function () {
      const silver = { id: 'silver', toJSON: () => ({ id: 'silver' }) };
      const gold = { id: 'gold', toJSON: () => ({ id: 'gold' }) };
      const originalMember = await Member.findOne();
      const savedProducts = {
        models: [silver],
        toJSON: () => [{ id: 'silver' }],
        fetch: sinon.stub().resolvesThis(),
      };
      const originalRelated = originalMember.related;
      originalMember.related = (relation) =>
        relation === 'products' ? savedProducts : originalRelated(relation);
      productRepository.get.callsFake(async ({ stripe_price_id }) =>
        stripe_price_id === 'old_price' ? silver : gold,
      );
      const updatedMember = {
        id: 'member_id_123',
        attributes: { status: 'paid' },
        _previousAttributes: { status: 'paid' },
        get: (key) => (key === 'status' ? 'paid' : 'test@example.com'),
        related: () => savedProducts,
      };
      Member.edit.onFirstCall().rejects(new Error('Could not save products'));
      Member.edit.onSecondCall().resolves(updatedMember);
      const repo = buildRepo();
      sinon.stub(repo, 'getSubscriptionByStripeID').resolves({
        id: 'stripe_sub_id_123',
        get: (key) =>
          ({ stripe_price_id: 'old_price', status: 'active', cancel_at_period_end: false })[key],
      });

      await repo.linkSubscription(
        { id: 'member_id_123', subscription: subscriptionData },
        { transacting: { executionPromise: Promise.resolve() } },
      );

      assert.deepEqual(Member.edit.firstCall.args[0].products, [{ id: 'gold' }]);
      sinon.assert.calledOnceWithExactly(automationsApi.notify, {
        eventName: 'paid_subscription_changed',
        source: 'member',
        memberId: 'member_id_123',
        memberStatus: 'paid',
        previousMemberStatus: 'paid',
        memberTierIds: ['silver'],
        previousMemberTierIds: ['silver'],
      });
      sinon.assert.notCalled(MemberProductEvent.add);
    });

    describe('legacy automations', function () {
      it('creates automation run when member status changes to paid', async function () {
        Member.edit.resolves({
          attributes: { status: 'paid' },
          _previousAttributes: { status: 'free' },
          get: sinon.stub().callsFake((key) => {
            const data = { status: 'paid' };
            return data[key];
          }),
        });

        const repo = buildRepo({
          Member,
          WelcomeEmailAutomationRun,
          MemberPaidSubscriptionEvent,
          StripeCustomerSubscription,
          MemberProductEvent,
          MemberStatusEvent,
          stripeAPIService,
          productRepository,
          Automation,
          OfferRedemption: mockOfferRedemption,
        });

        sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

        await repo.linkSubscription(
          {
            id: 'member_id_123',
            subscription: subscriptionData,
          },
          {
            transacting: {
              executionPromise: Promise.resolve(),
            },
            context: {},
          },
        );

        sinon.assert.calledOnce(WelcomeEmailAutomationRun.add);
        const runCall = WelcomeEmailAutomationRun.add.firstCall.args[0];
        assert.equal(runCall.welcome_email_automation_id, 'automation_id_paid');
        assert.equal(runCall.member_id, 'member_id_123');
        assert.equal(runCall.next_welcome_email_automated_email_id, 'automated_email_id_paid');
        assert.ok(runCall.ready_at);
        assert.equal(runCall.step_started_at, null);
        assert.equal(runCall.step_attempts, 0);
        assert.equal(runCall.exit_reason, null);
      });

      it('does NOT create automation run when the automations labs flag is enabled', async function () {
        labsIsSet.withArgs('automations').returns(true);

        Member.edit.resolves({
          attributes: { status: 'paid' },
          _previousAttributes: { status: 'free' },
          get: sinon.stub().callsFake((key) => {
            const data = { status: 'paid' };
            return data[key];
          }),
        });

        const repo = buildRepo({
          Member,
          WelcomeEmailAutomationRun,
          MemberPaidSubscriptionEvent,
          StripeCustomerSubscription,
          MemberProductEvent,
          MemberStatusEvent,
          stripeAPIService,
          productRepository,
          Automation,
          OfferRedemption: mockOfferRedemption,
        });

        sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

        await repo.linkSubscription(
          {
            id: 'member_id_123',
            subscription: subscriptionData,
          },
          {
            transacting: {
              executionPromise: Promise.resolve(),
            },
            context: {},
          },
        );

        sinon.assert.calledWithExactly(automationsApi.notify, {
          eventName: 'membership_started',
          source: 'member',
          memberId: 'member_id_123',
          memberStatus: 'paid',
          previousMemberStatus: 'free',
          memberTierIds: [],
        });
        sinon.assert.notCalled(WelcomeEmailAutomationRun.add);
        sinon.assert.notCalled(Automation.findOne);
      });

      it('does NOT create automation run for disallowed sources', async function () {
        Member.edit.resolves({
          attributes: { status: 'paid' },
          _previousAttributes: { status: 'free' },
          get: sinon.stub().callsFake((key) => {
            const data = { status: 'paid' };
            return data[key];
          }),
        });

        const repo = buildRepo({
          Member,
          WelcomeEmailAutomationRun,
          MemberPaidSubscriptionEvent,
          StripeCustomerSubscription,
          MemberProductEvent,
          MemberStatusEvent,
          stripeAPIService,
          productRepository,
          Automation,
          OfferRedemption: mockOfferRedemption,
        });

        sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

        const disallowedSources = [
          { name: 'import', context: { import: true } },
          { name: 'admin', context: { user: true } },
          { name: 'api', context: { api_key: true } },
        ];

        for (const source of disallowedSources) {
          WelcomeEmailAutomationRun.add.resetHistory();
          await repo.linkSubscription(
            {
              id: 'member_id_123',
              subscription: subscriptionData,
            },
            {
              transacting: {
                executionPromise: Promise.resolve(),
              },
              context: source.context,
            },
          );
          sinon.assert.notCalled(WelcomeEmailAutomationRun.add);
        }
      });

      it('does NOT create automation run when paid welcome email is inactive', async function () {
        Member.edit.resolves({
          attributes: { status: 'paid' },
          _previousAttributes: { status: 'free' },
          get: sinon.stub().callsFake((key) => {
            const data = { status: 'paid' };
            return data[key];
          }),
        });

        Automation.findOne.resolves({
          id: 'automation_id_paid',
          get: sinon.stub().callsFake((key) => {
            const data = { status: 'inactive' };
            return data[key];
          }),
          related: sinon.stub().callsFake((relation) => {
            assert.equal(relation, 'welcomeEmailAutomatedEmail');
            return {
              id: 'automated_email_id_paid',
              get: sinon.stub().callsFake((key) => {
                const data = { lexical: '{"root":{}}' };
                return data[key];
              }),
            };
          }),
        });

        const repo = buildRepo({
          Member,
          WelcomeEmailAutomationRun,
          MemberPaidSubscriptionEvent,
          StripeCustomerSubscription,
          MemberProductEvent,
          MemberStatusEvent,
          stripeAPIService,
          productRepository,
          Automation,
          OfferRedemption: mockOfferRedemption,
        });

        sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

        await repo.linkSubscription(
          {
            id: 'member_id_123',
            subscription: subscriptionData,
          },
          {
            transacting: {
              executionPromise: Promise.resolve(),
            },
            context: {},
          },
        );

        sinon.assert.notCalled(WelcomeEmailAutomationRun.add);
      });

      it('does NOT create automation run when previous status was "gift" (already received paid welcome at redemption)', async function () {
        Member.edit.resolves({
          attributes: { status: 'paid' },
          _previousAttributes: { status: 'gift' },
          get: sinon.stub().callsFake((key) => {
            const data = { status: 'paid' };
            return data[key];
          }),
        });

        const repo = buildRepo({
          Member,
          WelcomeEmailAutomationRun,
          MemberPaidSubscriptionEvent,
          StripeCustomerSubscription,
          MemberProductEvent,
          MemberStatusEvent,
          stripeAPIService,
          productRepository,
          Automation,
          OfferRedemption: mockOfferRedemption,
        });

        sinon.stub(repo, 'getSubscriptionByStripeID').resolves(null);

        await repo.linkSubscription(
          {
            id: 'member_id_123',
            subscription: subscriptionData,
          },
          {
            transacting: {
              executionPromise: Promise.resolve(),
            },
            context: {},
          },
        );

        sinon.assert.notCalled(WelcomeEmailAutomationRun.add);
      });
    });
  });

  describe('create - member status', function () {
    let memberAdd;

    beforeEach(function () {
      memberAdd = sinon.stub().resolves({
        id: 'member_id_status',
        get: sinon.stub().callsFake((key) => {
          const data = {
            email: 'test@example.com',
            status: 'free',
            created_at: new Date(),
          };
          return data[key];
        }),
        related: sinon.stub().returns({ models: [] }),
      });

      Member = {
        transaction: sinon.stub().callsFake((callback) => {
          return callback({ executionPromise: Promise.resolve() });
        }),
        add: memberAdd,
      };

      MemberStatusEvent = { add: sinon.stub().resolves() };
      MemberSubscribeEvent = { add: sinon.stub().resolves() };

      newslettersService = {
        getDefaultNewsletters: sinon.stub().resolves([]),
        getAll: sinon.stub().resolves([]),
      };

      Automation = {
        findOne: sinon.stub().resolves(null),
      };

      productRepository = {
        get: sinon.stub().resolves({
          id: 'tier_1',
          get: sinon.stub().withArgs('active').returns(true),
        }),
      };
    });

    it('defaults status to "free" when no status and no products are provided', async function () {
      await buildRepo().create({ email: 'test@example.com', name: 'Test Member' }, {});

      sinon.assert.calledOnce(memberAdd);
      assert.equal(memberAdd.firstCall.args[0].status, 'free');
    });

    it('defaults status to "comped" when no status is provided but a product is', async function () {
      await buildRepo().create(
        {
          email: 'test@example.com',
          name: 'Test Member',
          products: [{ id: 'tier_1' }],
        },
        {},
      );

      sinon.assert.calledOnce(memberAdd);
      assert.equal(memberAdd.firstCall.args[0].status, 'comped');
    });

    it('respects the status passed in data instead of overriding it', async function () {
      await buildRepo().create(
        {
          email: 'test@example.com',
          name: 'Test Member',
          status: 'gift',
        },
        {},
      );

      sinon.assert.calledOnce(memberAdd);
      assert.equal(memberAdd.firstCall.args[0].status, 'gift');
    });

    it('respects the status passed in data even when a product is passed', async function () {
      await buildRepo().create(
        {
          email: 'test@example.com',
          name: 'Test Member',
          status: 'gift',
          products: [{ id: 'tier_1' }],
        },
        {},
      );

      sinon.assert.calledOnce(memberAdd);
      assert.equal(memberAdd.firstCall.args[0].status, 'gift');
    });

    it('rejects invalid status in create', async function () {
      const repo = buildRepo();

      try {
        await repo.create(
          {
            email: 'test@example.com',
            name: 'Test Member',
            status: 'not-a-real-status',
          },
          {},
        );

        assert.fail('Expected create to reject invalid status');
      } catch (err) {
        assert.equal(err instanceof errors.ValidationError, true);
        assert.equal(err.property, 'status');
        assert.equal(err.message, 'Invalid member status, must be one of free, paid, comped, gift');
      }

      sinon.assert.notCalled(Member.add);
      sinon.assert.notCalled(Member.transaction);
    });

    it('allows gift members to be created on an archived tier (gift was valid at purchase time)', async function () {
      productRepository.get = sinon.stub().resolves({
        id: 'tier_1',
        get: sinon.stub().withArgs('active').returns(false),
      });

      await buildRepo().create(
        {
          email: 'test@example.com',
          name: 'Test Member',
          status: 'gift',
          products: [{ id: 'tier_1' }],
        },
        {},
      );

      sinon.assert.calledOnce(memberAdd);
      assert.equal(memberAdd.firstCall.args[0].status, 'gift');
    });

    it('rejects non-gift members being created on an archived tier', async function () {
      productRepository.get = sinon.stub().resolves({
        id: 'tier_1',
        get: sinon.stub().withArgs('active').returns(false),
      });

      try {
        await buildRepo().create(
          {
            email: 'test@example.com',
            name: 'Test Member',
            products: [{ id: 'tier_1' }],
          },
          {},
        );

        assert.fail('Expected create to reject archived tier for non-gift member');
      } catch (err) {
        assert.equal(err instanceof errors.BadRequestError, true);
        assert.equal(err.message, 'Cannot use archived Tiers');
      }

      sinon.assert.notCalled(memberAdd);
    });
  });

  describe('update - Stripe customer email', function () {
    let updateCustomerEmail;

    beforeEach(function () {
      updateCustomerEmail = sinon.stub().resolves();
      stripeAPIService = { configured: true, updateCustomerEmail };
      MemberEmailChangeEvent = { add: sinon.stub().resolves() };
      MemberStatusEvent = { add: sinon.stub().resolves() };
      Member = {
        findOne: sinon.stub().resolves({
          get: sinon.stub().withArgs('email').returns('old@example.com'),
          related: sinon.stub().returns({ models: [] }),
          load: sinon.stub().resolves(),
        }),
        edit: sinon.stub().resolves({
          id: 'member_1',
          attributes: { email: 'new@example.com', status: 'free' },
          _previousAttributes: { email: 'old@example.com', status: 'free' },
          _changed: { email: 'old@example.com' },
          get: sinon.stub().withArgs('email').returns('new@example.com'),
          related: sinon
            .stub()
            .withArgs('stripeCustomers')
            .returns({
              fetch: sinon.stub().resolves(),
              models: [{ get: sinon.stub().withArgs('customer_id').returns('cus_1') }],
            }),
        }),
      };
    });

    /** A transaction whose outcome the test decides. */
    function pendingTransaction() {
      let commit;
      let rollBack;
      const executionPromise = new Promise((resolve, reject) => {
        commit = resolve;
        rollBack = reject;
      });
      return { transacting: { executionPromise }, commit, rollBack };
    }

    it('sends the new address once the edit commits', async function () {
      const { transacting, commit } = pendingTransaction();

      await buildRepo().update({ email: 'new@example.com' }, { id: 'member_1', transacting });
      sinon.assert.notCalled(updateCustomerEmail);

      commit();
      await transacting.executionPromise;
      await new Promise(setImmediate);

      sinon.assert.calledOnceWithExactly(updateCustomerEmail, 'cus_1', 'new@example.com');
    });

    it('sends nothing when the edit rolls back, and logs that it did not', async function () {
      const loggingError = sinon.stub(logging, 'error');
      const { transacting, rollBack } = pendingTransaction();

      await buildRepo().update({ email: 'new@example.com' }, { id: 'member_1', transacting });
      rollBack(new Error('rolled back'));
      await transacting.executionPromise.catch(() => {});
      await new Promise(setImmediate);

      sinon.assert.notCalled(updateCustomerEmail);
      sinon.assert.calledOnce(loggingError);
    });
  });

  describe('update - member status', function () {
    let memberEdit;
    let existingProducts;
    let existingSubscriptions;
    let initialMember;

    beforeEach(function () {
      memberEdit = sinon.stub().callsFake((data) => {
        return {
          id: 'member_id_status',
          updated_at: new Date(),
          attributes: {
            email: 'test@example.com',
            status: data.status,
          },
          _previousAttributes: {
            email: 'test@example.com',
            status: data.status,
          },
          _changed: {},
          get: sinon.stub().callsFake((key) => {
            const memberData = {
              email: 'test@example.com',
              status: data.status,
            };
            return memberData[key];
          }),
          related: sinon.stub().withArgs('stripeCustomers').returns({
            fetch: sinon.stub().resolves(),
            models: [],
          }),
        };
      });

      existingProducts = [];
      existingSubscriptions = [];

      initialMember = {
        get: sinon.stub().withArgs('email').returns('test@example.com'),
        related: sinon.stub().callsFake((relation) => {
          if (relation === 'products') {
            return { models: existingProducts };
          }

          if (relation === 'stripeSubscriptions') {
            return { models: existingSubscriptions };
          }

          if (relation === 'newsletters') {
            return { models: [] };
          }

          return { models: [] };
        }),
        load: sinon.stub().resolves(),
      };

      Member = {
        edit: memberEdit,
        findOne: sinon.stub().resolves(initialMember),
      };

      MemberProductEvent = { add: sinon.stub().resolves() };
      MemberStatusEvent = { add: sinon.stub().resolves() };
      MemberSubscribeEvent = { add: sinon.stub().resolves() };

      newslettersService = {
        getDefaultNewsletters: sinon.stub().resolves([]),
        getAll: sinon.stub().resolves([]),
      };

      Automation = {
        findOne: sinon.stub().resolves(null),
      };

      productRepository = {
        get: sinon.stub().resolves({
          id: 'tier_1',
          get: sinon.stub().withArgs('active').returns(true),
        }),
      };

      stripeAPIService = {
        configured: false,
      };
    });

    it('rejects invalid status in update', async function () {
      const repo = buildRepo();

      try {
        await repo.update(
          {
            status: 'not-a-real-status',
          },
          {
            id: 'member_id_123',
          },
        );

        assert.fail('Expected update to reject invalid status');
      } catch (err) {
        assert.equal(err instanceof errors.ValidationError, true);
        assert.equal(err.property, 'status');
        assert.equal(err.message, 'Invalid member status, must be one of free, paid, comped, gift');
      }

      sinon.assert.notCalled(Member.edit);
    });

    it('defaults status to "comped" when adding a product without an explicit status', async function () {
      const repo = buildRepo();
      stripeAPIService.configured = true;

      await repo.update(
        {
          products: [{ id: 'tier_1' }],
        },
        {
          id: 'member_id_123',
        },
      );

      sinon.assert.calledOnce(memberEdit);
      assert.equal(memberEdit.firstCall.args[0].status, 'comped');
    });

    it('respects an explicit status when adding a product', async function () {
      const repo = buildRepo();
      stripeAPIService.configured = true;

      await repo.update(
        {
          status: 'gift',
          products: [{ id: 'tier_1' }],
        },
        {
          id: 'member_id_123',
        },
      );

      sinon.assert.calledOnce(memberEdit);
      assert.equal(memberEdit.firstCall.args[0].status, 'gift');
    });

    it('defaults status to "free" when removing all products without active subscriptions', async function () {
      const repo = buildRepo();
      stripeAPIService.configured = true;
      existingProducts = [{ id: 'tier_1' }];

      await repo.update(
        {
          products: [],
        },
        {
          id: 'member_id_123',
        },
      );

      sinon.assert.calledOnce(memberEdit);
      assert.equal(memberEdit.firstCall.args[0].status, 'free');
    });

    it('allows gift redemption on an archived tier (gift was valid at purchase time)', async function () {
      productRepository.get = sinon.stub().resolves({
        id: 'tier_1',
        get: sinon.stub().withArgs('active').returns(false),
      });
      stripeAPIService.configured = true;

      await buildRepo().update(
        {
          status: 'gift',
          products: [{ id: 'tier_1' }],
        },
        {
          id: 'member_id_123',
        },
      );

      sinon.assert.calledOnce(memberEdit);
      assert.equal(memberEdit.firstCall.args[0].status, 'gift');
    });

    it('rejects adding an archived tier to a non-gift member', async function () {
      productRepository.get = sinon.stub().resolves({
        id: 'tier_1',
        get: sinon.stub().withArgs('active').returns(false),
      });
      stripeAPIService.configured = true;

      try {
        await buildRepo().update(
          {
            products: [{ id: 'tier_1' }],
          },
          {
            id: 'member_id_123',
          },
        );

        assert.fail('Expected update to reject archived tier for non-gift member');
      } catch (err) {
        assert.equal(err instanceof errors.BadRequestError, true);
        assert.equal(err.message, 'Cannot use archived Tiers');
      }

      sinon.assert.notCalled(memberEdit);
    });
  });

  describe('destroy', function () {
    it('returns early when member does not exist', async function () {
      Member = {
        findOne: sinon.stub().resolves(null),
        destroy: sinon.stub(),
      };

      const repo = buildRepo();

      await repo.destroy({ id: 'nonexistent' }, {});

      sinon.assert.notCalled(Member.destroy);
    });
  });
});
