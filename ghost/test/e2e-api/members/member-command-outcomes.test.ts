import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const { agentProvider, fixtureManager, mockManager } = require('../../utils/e2e-framework');
const { stripeMocker } = require('../../utils/e2e-framework-mock-manager');
const DomainEvents = require('@tryghost/domain-events');
const sinon = require('sinon');
const settingsCache = require('../../../core/shared/settings-cache');
const settingsHelpers = require('../../../core/server/services/settings-helpers');
const { GhostMailer } = require('../../../core/server/lib/mail');
const models = require('../../../core/server/models');
const membersService = require('../../../core/server/services/members');

interface Agent {
  get: (_url: string) => any;
  put: (_url: string) => any;
  post: (_url: string) => any;
}

interface AdminAgent extends Agent {
  loginAsOwner: () => Promise<void>;
}

const STRIPE_DOWN = [500, { error: { type: 'api_error', message: 'Stripe is down' } }];

describe('Member commands as recorded for dashboards', function () {
  let adminAgent: AdminAgent;
  let membersAgent: Agent;
  let metrics: { tracked: (_name: string) => Record<string, unknown>[] };
  let email: string;
  let tierId: string;
  let subscriptionId: string;

  async function identityOf(address = email): Promise<string> {
    const member = await models.Member.findOne({ email: address }, { require: true });
    return membersService.api.getMemberIdentityToken(member.get('transient_id'));
  }

  beforeAll(async function () {
    ({ adminAgent, membersAgent } = await agentProvider.getAgentsForMembers());
    await fixtureManager.init('newsletters', 'members:newsletters');
    await adminAgent.loginAsOwner();
  });

  beforeEach(async function () {
    mockManager.mockMail();
    mockManager.mockStripe();
    const tier = await stripeMocker.createTier({
      currency: 'usd',
      monthly_price: 500,
      yearly_price: 5000,
    });
    tierId = tier.id;
    email = `paying-${Date.now()}@example.com`;
    await adminAgent
      .post('members/')
      .body({ members: [{ email }] })
      .expectStatus(201);
    const customer = stripeMocker.createCustomer({ email });
    const price = await stripeMocker.getPriceForTier(tier.get('slug'), 'month');
    ({ id: subscriptionId } = await stripeMocker.createSubscription({ customer, price }));
    await DomainEvents.allSettled();
    metrics = mockManager.mockMetrics();
  });

  afterEach(function () {
    mockManager.restore();
  });

  describe('cancelling and continuing a subscription', function () {
    async function updateSubscription(
      body: Record<string, unknown>,
      status: number,
      subscription = subscriptionId,
    ) {
      return membersAgent
        .put(`/api/subscriptions/${subscription}/`)
        .body({ identity: await identityOf(), ...body })
        .expectStatus(status);
    }

    const cancels = () => metrics.tracked('members.subscription.cancel');
    const continues = () => metrics.tracked('members.subscription.continue');

    it('records a cancel at the end of the period', async function () {
      await updateSubscription({ cancel_at_period_end: true }, 204);

      expect(cancels()).toMatchObject([
        {
          event: { outcome: 'success' },
          labels: {
            request: 'cancel_at_period_end',
            takes_effect: 'period_end',
            result: 'handled',
          },
        },
      ]);
      assert.deepEqual(continues(), []);
    });

    it('records a smart cancel of a subscription in good standing', async function () {
      await updateSubscription({ smart_cancel: true }, 204);

      expect(cancels()).toMatchObject([
        {
          event: { outcome: 'success' },
          labels: { request: 'smart_cancel', takes_effect: 'period_end', result: 'handled' },
        },
      ]);
    });

    it('records a smart cancel of an unpaid subscription as taking effect immediately', async function () {
      await models.StripeCustomerSubscription.where({ subscription_id: subscriptionId }).save(
        { status: 'past_due' },
        { patch: true, method: 'update' },
      );

      await updateSubscription({ smart_cancel: true }, 204);

      expect(cancels()).toMatchObject([
        {
          event: { outcome: 'success' },
          labels: { request: 'smart_cancel', takes_effect: 'immediately', result: 'handled' },
        },
      ]);
    });

    it('records a subscription continued', async function () {
      await updateSubscription({ cancel_at_period_end: true }, 204);
      await updateSubscription({ cancel_at_period_end: false }, 204);

      expect(continues()).toMatchObject([
        { event: { outcome: 'success' }, labels: { result: 'handled' } },
      ]);
      assert.equal(cancels().length, 1);
    });

    it('records a cancel of a subscription the member does not have as refused', async function () {
      await updateSubscription({ cancel_at_period_end: true }, 404, 'sub_not_theirs');

      expect(cancels()).toMatchObject([
        {
          event: { outcome: 'success' },
          labels: { result: 'refused', reason: 'subscription_not_found', owner: 'buyer' },
        },
      ]);
    });

    it('records a cancel that failed as Stripe was unavailable', async function () {
      stripeMocker.failures.push({ resource: 'subscriptions', reply: STRIPE_DOWN });

      await updateSubscription({ smart_cancel: true }, 500);

      expect(cancels()).toMatchObject([
        { event: { outcome: 'failure' }, error: { type: 'StripeAPIError' } },
      ]);
    });

    it('records a change of tier sent with a cancel as a change of tier alone', async function () {
      await updateSubscription({ tierId, cadence: 'month', cancel_at_period_end: true }, 204);

      assert.equal(metrics.tracked('members.tier_change').length, 1);
      assert.deepEqual(cancels(), []);
    });
  });

  describe.each([
    [
      'the billing portal',
      '/api/create-stripe-billing-portal-session/',
      'members.billing_portal.start',
    ],
    [
      'a payment method update',
      '/api/create-stripe-update-session/',
      'members.payment_method.start',
    ],
  ])('starting %s', function (_name, url, span) {
    const starts = () => metrics.tracked(span);

    it('records a session started', async function () {
      await membersAgent
        .post(url)
        .body({ identity: await identityOf() })
        .expectStatus(200);

      expect(starts()).toMatchObject([
        { event: { outcome: 'success' }, labels: { result: 'handled' } },
      ]);
    });

    it('records a request without an identity as refused', async function () {
      await membersAgent.post(url).body({}).expectStatus(400);

      expect(starts()).toMatchObject([
        {
          event: { outcome: 'success' },
          labels: { result: 'refused', reason: 'identity_missing', owner: 'buyer' },
        },
      ]);
    });

    it('records a request for a subscription the member does not have as refused', async function () {
      await membersAgent
        .post(url)
        .body({ identity: await identityOf(), subscription_id: 'sub_not_theirs' })
        .expectStatus(404);

      expect(starts()).toMatchObject([
        {
          event: { outcome: 'success' },
          labels: { result: 'refused', reason: 'subscription_not_found', owner: 'buyer' },
        },
      ]);
    });

    it('records a start that failed as Stripe was unavailable', async function () {
      stripeMocker.failures.push({ reply: STRIPE_DOWN });

      await membersAgent
        .post(url)
        .body({ identity: await identityOf() })
        .expectStatus(500);

      expect(starts()).toMatchObject([
        { event: { outcome: 'failure' }, error: { type: 'StripeAPIError' } },
      ]);
    });
  });

  describe('changing email address', function () {
    const starts = () => metrics.tracked('members.email_change.start');

    it('records a confirmation link sent', async function () {
      await membersAgent
        .post('/api/member/email/')
        .body({ identity: await identityOf(), email: `new-${email}` })
        .expectStatus(201);

      expect(starts()).toMatchObject([
        { event: { outcome: 'success' }, labels: { result: 'handled' } },
      ]);
    });

    it('records a change to an address another member holds as refused', async function () {
      await membersAgent
        .post('/api/member/email/')
        .body({ identity: await identityOf(), email: 'member1@test.com' })
        .expectStatus(201);

      expect(starts()).toMatchObject([
        {
          event: { outcome: 'success' },
          labels: { result: 'refused', reason: 'email_taken', owner: 'buyer' },
        },
      ]);
    });

    it('records a change to a blocked domain as refused', async function () {
      settingsCache.set('all_blocked_email_domains', { value: ['blocked.example'] });

      try {
        await membersAgent
          .post('/api/member/email/')
          .body({ identity: await identityOf(), email: 'new@blocked.example' })
          .expectStatus(400);
      } finally {
        settingsCache.set('all_blocked_email_domains', { value: [] });
      }

      expect(starts()).toMatchObject([
        {
          event: { outcome: 'success' },
          labels: { result: 'refused', reason: 'email_domain_blocked', owner: 'buyer' },
        },
      ]);
    });

    it('records a confirmation link that failed to send', async function () {
      GhostMailer.prototype.sendMail.restore();
      sinon
        .stub(GhostMailer.prototype, 'sendMail')
        .rejects(new Error('The mail server went away.'));

      await membersAgent
        .post('/api/member/email/')
        .body({ identity: await identityOf(), email: `new-${email}` })
        .expectStatus(500);

      expect(starts()).toMatchObject([{ event: { outcome: 'failure' } }]);
    });
  });

  describe('changing newsletter preferences from an unsubscribe link', function () {
    const updates = () => metrics.tracked('members.newsletters.update');

    async function updateNewsletters(body: Record<string, unknown>, status: number) {
      const member = await models.Member.findOne({ email }, { require: true });
      const key = crypto
        .createHmac('sha256', settingsHelpers.getMembersValidationKey())
        .update(member.get('uuid'))
        .digest('hex');
      return membersAgent
        .put(`/api/member/newsletters/?uuid=${member.get('uuid')}&key=${key}`)
        .body(body)
        .expectStatus(status);
    }

    it('records preferences saved', async function () {
      await updateNewsletters({ newsletters: [] }, 200);

      expect(updates()).toMatchObject([
        { event: { outcome: 'success' }, labels: { result: 'handled' } },
      ]);
    });

    it('records nothing for a link with a key that is not the member’s', async function () {
      const member = await models.Member.findOne({ email }, { require: true });

      await membersAgent
        .put(`/api/member/newsletters/?uuid=${member.get('uuid')}&key=forged`)
        .body({ newsletters: [] })
        .expectStatus(401);

      assert.deepEqual(updates(), []);
    });

    it('records preferences that failed to save', async function () {
      sinon
        .stub(membersService.api.members, 'update')
        .rejects(new Error('The database went away.'));

      await updateNewsletters({ newsletters: [] }, 400);

      expect(updates()).toMatchObject([
        { event: { outcome: 'failure' }, error: { type: 'Error' } },
      ]);
    });
  });
});
