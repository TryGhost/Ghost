import assert from 'node:assert/strict';
import { z } from 'zod';
import type * as Framework from '../../utils/e2e-framework';
import type { FailureOwner, RefusalOwner } from '../../../core/server/lib/tracing/outcome';
import type { FailureReason } from '../../../core/server/services/stripe/failures';
import type { CheckoutSessionRefusalReason } from '../../../core/server/services/stripe/tracking';

// Loaded with `require` rather than `import`, because under Vitest an `import` of a CommonJS
// module gets a separate copy of it. With `require`, the test shares the module instances Ghost
// boots with, so the mock manager's stubs reach Ghost and its `restore` removes them.
const { agentProvider, fixtureManager, mockManager } = require('../../utils/e2e-framework');
const models = require('../../../core/server/models');
const stripeService = require('../../../core/server/services/stripe');
const logging = require('@tryghost/logging');
const sinon = require('sinon');

type Agents = Awaited<ReturnType<typeof Framework.agentProvider.getAgentsForMembers>>;

interface MockedMetrics {
  tracked: (_name: string) => Record<string, unknown>[];
}

describe('Checkout session outcomes', function () {
  const { stripeMocker } = mockManager;
  let adminAgent: Agents['adminAgent'];
  let membersAgent: Agents['membersAgent'];
  let metrics: MockedMetrics;
  let paidTierId: string;

  const design = {
    button_color: '#ff5a1f',
    background_color: '#ffffff',
    border_style: 'pill',
    font_family: 'roboto_slab',
  };

  async function setDesign() {
    await adminAgent
      .put('/stripe/checkout/config/')
      .body({ checkout_config: [{ design: { customize: true, ...design } }] })
      .expectStatus(200);
  }

  // The phone number saves into one custom field, so it's the simplest part to set up.
  async function askForPhone() {
    await adminAgent
      .post('/members/metafields/custom/')
      .body({ members_metafields: [{ name: 'Contact phone', type: 'phone' }] })
      .expectStatus(201);
    await adminAgent
      .put('/stripe/checkout/config/')
      .body({ checkout_config: [{ phone: { collect: true, custom_field_key: 'contact_phone' } }] })
      .expectStatus(200);
  }

  function startCheckout(status = 200) {
    return membersAgent
      .post('/api/create-stripe-checkout-session/')
      .body({ tierId: paidTierId, cadence: 'month' })
      .expectStatus(status);
  }

  const sessions = () => metrics.tracked('stripe_checkout.session');
  const checkouts = () => metrics.tracked('stripe_checkout.start');

  beforeAll(async function () {
    const agents = await agentProvider.getAgentsForMembers();
    adminAgent = agents.adminAgent;
    membersAgent = agents.membersAgent;
    await fixtureManager.init('members');
    await adminAgent.loginAsOwner();

    const { body } = await adminAgent.get('/tiers/').expectStatus(200);
    paidTierId = body.tiers.find((tier: { type: string }) => tier.type === 'paid').id;
  });

  beforeEach(function () {
    mockManager.mockStripe();
    metrics = mockManager.mockMetrics();
  });

  afterEach(async function () {
    mockManager.restore();
    await models.Base.knex('stripe_checkout_config').del();
    await models.Base.knex('members_metafield_bindings').del();
    await models.Base.knex('tier_requirement_tiers').del();
    await models.Base.knex('tier_requirements').del();
    await models.Base.knex('members_metafields').del();
  });

  it('records each checkout a buyer starts, beside its session', async function () {
    await startCheckout();

    expect(checkouts()).toMatchObject([
      { event: { outcome: 'success' }, labels: { type: 'subscription' } },
    ]);
    assert.equal(sessions().length, 1);
  });

  it('continues the trace a request names in its traceparent, and starts a trace for a request that names none it can read', async function () {
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const spanId = '00f067aa0ba902b7';
    for (const traceparent of [`00-${traceId}-${spanId}-01`, `01-${traceId}-${spanId}-01`]) {
      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .header('traceparent', traceparent)
        .body({ tierId: paidTierId, cadence: 'month' })
        .expectStatus(200);
    }

    const [continued, alone] = checkouts();
    expect(continued).toMatchObject({ trace: { id: traceId }, parent: { id: spanId } });
    expect(alone).not.toHaveProperty('parent');
    expect(alone).not.toMatchObject({ trace: { id: traceId } });
    expect(sessions()).toMatchObject([
      { trace: { id: traceId }, parent: continued.span },
      { trace: alone.trace, parent: alone.span },
    ]);
  });

  it('records the trace each kind of checkout was started in on its session, as the session’s own span', async function () {
    const membersService = require('../../../core/server/services/members');
    const member = await models.Member.findOne({ email: 'member1@test.com' });
    const identity = await membersService.api.getMemberIdentityToken(member.get('transient_id'));
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const checkout = '/api/create-stripe-checkout-session/';
    const requests = [
      { path: checkout, body: { tierId: paidTierId, cadence: 'month' } },
      {
        path: checkout,
        body: { type: 'donation', customerEmail: 'donor@example.com', metadata: {} },
      },
      {
        path: checkout,
        body: {
          type: 'gift',
          tierId: paidTierId,
          cadence: 'month',
          customerEmail: 'gift-buyer@example.com',
          metadata: {},
        },
      },
      { path: '/api/create-stripe-update-session/', body: { identity } },
    ];
    for (const { path, body } of requests) {
      await membersAgent
        .post(path)
        .header('traceparent', `00-${traceId}-00f067aa0ba902b7-01`)
        .body(body)
        .expectStatus(200);
    }

    const Traced = z.object({ span: z.object({ id: z.string() }) });
    const held: { metadata: Record<string, string> }[] = stripeMocker.checkoutSessions;
    assert.equal(held.length, requests.length);
    assert.deepEqual(
      held.map(({ metadata }) => metadata.ghost_traceparent),
      sessions().map((span) => `00-${traceId}-${Traced.parse(span).span.id}-01`),
    );
  });

  it('records the trace Ghost starts for a checkout no request names a trace for, never one its client’s metadata names', async function () {
    await membersAgent
      .post('/api/create-stripe-checkout-session/')
      .body({
        tierId: paidTierId,
        cadence: 'month',
        metadata: { ghost_traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01' },
      })
      .expectStatus(200);

    const Traced = z.object({
      trace: z.object({ id: z.string() }),
      span: z.object({ id: z.string() }),
    });
    const [started] = checkouts().map((span) => Traced.parse(span));
    const [session] = sessions().map((span) => Traced.parse(span));
    assert.equal(
      stripeMocker.checkoutSessions.at(-1).metadata.ghost_traceparent,
      `00-${started.trace.id}-${session.span.id}-01`,
    );
  });

  it('records the kind of each checkout a buyer starts', async function () {
    for (const body of [
      { type: 'donation', customerEmail: 'donor@example.com', metadata: {} },
      {
        type: 'gift',
        tierId: paidTierId,
        cadence: 'month',
        customerEmail: 'gift-buyer@example.com',
        metadata: {},
      },
    ]) {
      await membersAgent.post('/api/create-stripe-checkout-session/').body(body).expectStatus(200);
    }

    expect(checkouts()).toMatchObject([
      { event: { outcome: 'success' }, labels: { type: 'donation' } },
      { event: { outcome: 'success' }, labels: { type: 'gift' } },
    ]);
  });

  it('records who the buyer of each checkout is to the site', async function () {
    const membersService = require('../../../core/server/services/members');
    const member = await models.Member.findOne({ email: 'member1@test.com' });
    const identity = await membersService.api.getMemberIdentityToken(member.get('transient_id'));
    for (const buyer of [{}, { identity }, { customerEmail: 'member1@test.com' }]) {
      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({ tierId: paidTierId, cadence: 'month', ...buyer })
        .expectStatus(200);
    }

    expect(checkouts()).toMatchObject([
      { event: { outcome: 'success' }, labels: { member: 'new' } },
      { event: { outcome: 'success' }, labels: { member: 'signed_in' } },
      { event: { outcome: 'success' }, labels: { member: 'unverified' } },
    ]);
  });

  it('records each checkout event by the kind of checkout it completes, and none when it completes nothing', async function () {
    mockManager.mockMail();
    const payment = (metadata: Record<string, unknown>, paymentStatus = 'paid') => ({
      id: `cs_${crypto.randomUUID()}`,
      mode: 'payment',
      payment_status: paymentStatus,
      amount_total: 500,
      currency: 'usd',
      customer: null,
      customer_details: { name: 'A reader', email: 'reader@example.com' },
      metadata,
    });

    await stripeMocker.sendWebhook({
      type: 'checkout.session.completed',
      data: { object: payment({ ghost_donation: true }) },
    });
    // A gift paid with a method that settles later completes once Stripe says it has
    await stripeMocker.sendWebhook({
      type: 'checkout.session.completed',
      data: { object: payment({ ghost_gift: true }, 'unpaid') },
    });
    await stripeMocker.sendWebhook({
      type: 'checkout.session.async_payment_failed',
      data: { object: payment({ ghost_gift: true }, 'unpaid') },
    });

    assert.deepEqual(
      metrics.tracked('stripe_checkout.complete').map(({ labels }) => labels),
      [{ type: 'donation', shipping: 'none', phone: 'none', result: 'handled' }],
    );
  });

  it('records a checkout Ghost refused under its refusal, with no session', async function () {
    await membersAgent
      .post('/api/create-stripe-checkout-session/')
      .body({ tierId: '0123456789abcdef01234567', cadence: 'month' })
      .expectStatus(400);

    expect(checkouts()).toMatchObject([
      {
        event: { outcome: 'failure' },
        error: { type: 'BadRequestError' },
        labels: { type: 'subscription' },
      },
    ]);
    assert.deepEqual(sessions(), []);
  });

  it('records a checkout Ghost refused for a kind it doesn’t offer, with no kind', async function () {
    await membersAgent
      .post('/api/create-stripe-checkout-session/')
      .body({ type: 'layaway', tierId: paidTierId, cadence: 'month' })
      .expectStatus(400);

    expect(checkouts()).toEqual([
      expect.objectContaining({ error: { type: 'BadRequestError' }, labels: {} }),
    ]);
    assert.deepEqual(sessions(), []);
  });

  it('records a checkout Stripe failed under Stripe’s error, as its session does', async function () {
    stripeMocker.checkoutSessionError = { type: 'api_error', message: 'Stripe is down' };
    await startCheckout(400);

    for (const outcomes of [checkouts(), sessions()]) {
      expect(outcomes).toMatchObject([
        { event: { outcome: 'failure' }, error: { type: 'StripeAPIError' } },
      ]);
    }
  });

  it('records a session created without a design', async function () {
    await startCheckout();

    expect(sessions()).toMatchObject([
      { event: { outcome: 'success' }, labels: { design: 'none' } },
    ]);
  });

  it('records a session created in the publisher design', async function () {
    await setDesign();
    await startCheckout();

    expect(sessions()).toMatchObject([
      { event: { outcome: 'success' }, labels: { design: 'applied' } },
    ]);
  });

  it('records a session that went ahead in Stripe’s design when Stripe refused the publisher’s', async function () {
    await setDesign();
    stripeMocker.refuseCheckoutDesign = true;
    await startCheckout();

    assert.equal(stripeMocker.checkoutSessions.at(-1).branding_settings, undefined);
    expect(sessions()).toMatchObject([
      { event: { outcome: 'success' }, labels: { design: 'refused' } },
    ]);
  });

  it('records each part of the checkout a session was sent with', async function () {
    await askForPhone();
    await startCheckout();

    expect(sessions()).toMatchObject([
      {
        event: { outcome: 'success' },
        labels: { design: 'none', shipping: 'none', phone: 'applied' },
      },
    ]);
  });

  it('records a collected part Stripe refused by name, as the session went ahead without it', async function () {
    await askForPhone();
    stripeMocker.checkoutParamRefusal = {
      param: 'phone_number_collection',
      error: {
        type: 'invalid_request_error',
        param: 'phone_number_collection[enabled]',
        message: 'Phone number collection is not available.',
      },
    };
    await startCheckout();

    assert.equal(stripeMocker.checkoutSessions.at(-1).phone_number_collection, undefined);
    expect(sessions()).toMatchObject([
      { event: { outcome: 'success' }, labels: { phone: 'refused' } },
    ]);
  });

  it('records every part as dropped when Stripe refused the session without naming why, and it went ahead without them', async function () {
    await setDesign();
    await askForPhone();
    stripeMocker.checkoutParamRefusal = {
      param: 'phone_number_collection',
      error: { type: 'invalid_request_error', message: 'Phone number collection needs more.' },
    };
    await startCheckout();

    const session = stripeMocker.checkoutSessions.at(-1);
    assert.equal(session.phone_number_collection, undefined);
    assert.equal(session.branding_settings, undefined);
    expect(sessions()).toMatchObject([
      { event: { outcome: 'success' }, labels: { design: 'dropped', phone: 'dropped' } },
    ]);
  });

  it('records a session Stripe refused without naming why, even sent without the checkout’s parts', async function () {
    await setDesign();
    stripeMocker.checkoutSessionError = {
      type: 'invalid_request_error',
      message: 'Your account cannot currently make live charges.',
    };
    await startCheckout(400);

    expect(sessions()).toMatchObject([
      {
        event: { outcome: 'success' },
        labels: { design: 'dropped', result: 'refused', reason: 'live_charges_disabled' },
      },
    ]);
  });

  it('records a session Stripe failed with its error’s code, never its message', async function () {
    await setDesign();
    stripeMocker.checkoutSessionError = {
      type: 'invalid_request_error',
      code: 'parameter_missing',
      param: 'currency',
      message: 'Missing required param: currency.',
    };
    await startCheckout(400);

    expect(sessions()).toMatchObject([
      { event: { outcome: 'failure' }, labels: { design: 'applied' } },
    ]);
    assert.deepEqual(
      sessions().map((session) => session.error),
      [{ type: 'parameter_missing' }],
    );
  });

  /** Stripe's answer when it refuses a request as invalid. */
  const refusal = (error: { code?: string; param?: string; message: string }) =>
    [400, { error: { type: 'invalid_request_error', ...error } }] as const;
  const refused = (reason: CheckoutSessionRefusalReason, owner: RefusalOwner) => ({
    event: { outcome: 'success' },
    labels: { result: 'refused', reason, owner },
  });
  const failed = (reason: FailureReason, owner: FailureOwner) => ({
    event: { outcome: 'failure' },
    labels: { result: 'failed', reason, owner },
  });
  const donation = { type: 'donation', customerEmail: 'donor@example.com', metadata: {} };

  // Each answer is what Stripe sends at Ghost's pinned API version, measured in Stripe's test
  // mode. Test mode can't refuse for the state of the publisher's account, so those two answers
  // are as production's exception logs show them, with no code. Stripe sets a code on few
  // refusals, so most are told apart by the words their message starts with.
  const turnedDown = [
    {
      name: 'a buyer whose Stripe customer pays in another currency than the price',
      reply: refusal({
        message:
          'The currency of the selected prices (brl) does not match the customer currency (usd).',
      }),
      span: refused('customer_currency_mismatch', 'site'),
    },
    {
      name: 'a currency the publisher has activated no payment method for',
      reply: refusal({ message: 'No valid payment method types for this Checkout Session.' }),
      span: refused('payment_methods_unavailable', 'site'),
    },
    {
      name: 'a Stripe account that can’t take live payments yet',
      reply: refusal({ message: 'Your account cannot currently make live charges.' }),
      span: refused('live_charges_disabled', 'site'),
    },
    {
      name: 'an email address the buyer mistyped',
      reply: refusal({
        code: 'email_invalid',
        param: 'customer_email',
        message: 'Invalid email address: member@example',
      }),
      span: refused('buyer_email_invalid', 'buyer'),
    },
    {
      name: 'the publisher revoking Ghost’s access to their Stripe account',
      reply: [
        401,
        {
          error: {
            type: 'invalid_request_error',
            code: 'platform_api_key_expired',
            message:
              'Expired API Key provided: sk_live_***. Platform access may have been revoked.',
          },
        },
      ] as const,
      span: refused('stripe_access_revoked', 'site'),
    },
    {
      name: 'Stripe being too busy to answer',
      reply: [
        429,
        {
          error: {
            type: 'invalid_request_error',
            code: 'lock_timeout',
            message:
              'This object cannot be accessed right now because another API request or Stripe process is currently accessing it.',
          },
        },
      ] as const,
      span: failed('stripe_unavailable', 'dependency'),
    },
    {
      name: 'metadata longer than Stripe takes',
      reply: refusal({
        param: 'metadata',
        message:
          'Metadata values can have up to 500 characters, but you passed in a value that is 501 characters.',
      }),
      span: failed('unclassified', 'ghost'),
    },
    {
      name: 'a parameter Ghost left out',
      reply: refusal({
        code: 'parameter_missing',
        param: 'currency',
        message: 'Missing required param: currency.',
      }),
      span: failed('unclassified', 'ghost'),
    },
    {
      // An archived price stays Ghost's: Ghost replaces a tier's archived price before it creates
      // a session, and could do the same for the donation price.
      name: 'a donation price archived in Stripe',
      checkout: donation,
      reply: refusal({
        param: 'line_items[0][price]',
        message: 'The price specified is inactive. This field only accepts active prices.',
      }),
      span: failed('unclassified', 'ghost'),
    },
  ];

  // Named with `%s`, as Vitest quotes and shortens a name it reads from an object with `$name`.
  it.each(turnedDown.map((session) => [session.name, session] as const))(
    'records who can fix a session Stripe turned down for %s',
    async function (_name, { checkout = { tierId: paidTierId, cadence: 'month' }, reply, span }) {
      stripeMocker.failures.push({ resource: 'checkout/sessions', reply });
      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body(checkout)
        .expectStatus(400);

      expect(sessions()).toMatchObject([span]);
    },
  );

  it('logs a failed session’s exception once for each span it fails, with Stripe’s message as the line and that span’s ids', async function () {
    const reason = 'The price specified is inactive. This field only accepts active prices.';
    const errors = sinon.stub(logging, 'error');
    stripeMocker.checkoutSessionError = { type: 'invalid_request_error', message: reason };
    await startCheckout(400);

    // `logging.error` is called either with the error itself or with an object of fields that
    // holds the error under `err`. Matching both finds every line logged about Stripe's refusal,
    // so the assertion below also shows that no other code logs the refusal.
    const CarriesReason = z.union([
      z.object({ message: z.literal(reason) }),
      z.object({ err: z.object({ message: z.literal(reason) }) }),
    ]);
    const lines = errors.args.filter(
      ([first]: unknown[]) => CarriesReason.safeParse(first).success,
    );
    const [session] = sessions();
    const [checkout] = checkouts();
    // The tracer logs each exception without a message, so Ghost's logger uses the error's
    // message, here Stripe's reason, as the line's message.
    expect(lines).toMatchObject([
      [
        {
          event: { name: 'stripe_checkout.session.exception' },
          trace: session.trace,
          span: session.span,
          error: { type: 'StripeInvalidRequestError' },
          labels: { design: 'none' },
        },
      ],
      [
        {
          event: { name: 'stripe_checkout.start.exception' },
          trace: checkout.trace,
          span: checkout.span,
          error: { type: 'StripeInvalidRequestError' },
        },
      ],
    ]);
  });

  it('records nothing for a preview, which is not a buyer’s session', async function () {
    await adminAgent
      .post('/stripe/checkout/preview/')
      .body({ checkout_preview: [{ tier_id: paidTierId, design: { customize: true, ...design } }] })
      .expectStatus(200);

    assert.deepEqual(sessions(), []);
  });

  it('records nothing for reading the Stripe dashboard’s branding, which is not a buyer’s session', async function () {
    await adminAgent.get('/stripe/checkout/branding/').expectStatus(200);

    assert.equal(stripeMocker.checkoutSessions.length, 1);
    assert.deepEqual(sessions(), []);
  });

  describe('on a site not connected to Stripe', function () {
    beforeEach(async function () {
      await mockManager.disableStripe();
    });

    afterEach(async function () {
      await stripeService.init();
    });

    it('answers a checkout that failed before reaching Stripe as a server error, recording and logging it under the error that stopped it', async function () {
      const errors = sinon.stub(logging, 'error');
      await startCheckout(500);

      expect(checkouts()).toMatchObject([
        { event: { outcome: 'failure' }, error: { type: 'TypeError' } },
      ]);
      assert.deepEqual(sessions(), []);
      const Exception = z.object({
        event: z.object({ name: z.literal('stripe_checkout.start.exception') }),
      });
      const lines = errors.args.filter(([first]: unknown[]) => Exception.safeParse(first).success);
      expect(lines).toMatchObject([[{ error: { type: 'TypeError' } }]]);
    });
  });
});
