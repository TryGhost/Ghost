/**
 * What Ghost's Stripe webhook does today for every kind of event and failure seen on Ghost(Pro):
 * the HTTP status Ghost responds with, which decides whether Stripe retries the event, what Ghost
 * writes to its own tables and to Stripe, and the spans it records. Several of these outcomes are
 * bugs or publisher setup problems. The tests pin them as they are, so a change to any of them
 * shows up here as a deliberate change to its test.
 *
 * Events arrive over HTTP, signed as Stripe signs them. Stripe's API is the suite's stateful fake,
 * which holds the objects each test creates, so a test pins what Ghost does rather than which
 * requests it makes to Stripe on the way.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import Stripe from 'stripe';
import { z } from 'zod';
import type * as Framework from '../../utils/e2e-framework';
import { mockSystemTime } from '../../utils/clock-utils';
import type { Owner } from '../../../core/server/lib/tracing/outcome';
import type { FailureReason } from '../../../core/server/services/stripe/failures';
import type { WebhookRefusalReason } from '../../../core/server/services/stripe/webhook/outcome';

// Loaded with `require` rather than `import`, because under Vitest an `import` of a CommonJS
// module gets a separate copy of it. With `require`, the test shares the module instances Ghost
// boots with, so the mock manager's stubs reach Ghost and its `restore` removes them.
const { agentProvider, mockManager, fixtureManager } = require('../../utils/e2e-framework');
const models = require('../../../core/server/models');
const db = require('../../../core/server/data/db');
const { tables } = require('../../../core/server/data/schema');
const config = require('../../../core/shared/config');
const StripeAPI = require('../../../core/server/services/stripe/stripe-api');
const DomainEvents = require('@tryghost/domain-events');
const sinon = require('sinon');
const logging = require('@tryghost/logging');
const sentry = require('../../../core/shared/sentry');

/** The line Ghost logs for each delivery the webhook refuses. */
const RefusalLine = z.object({ event: z.object({ name: z.literal('stripe.webhook.refused') }) });

/** The line Ghost logs for an event Stripe sent at another API version than Ghost's endpoint's. */
const VersionMismatchLine = z
  .object({
    event: z.object({ name: z.literal('stripe.webhook.api_version_mismatch') }),
    api_version: z.string(),
    expected_api_version: z.string(),
  })
  .transform(({ api_version, expected_api_version }) => ({ api_version, expected_api_version }));

type Agents = Awaited<ReturnType<typeof Framework.agentProvider.getAgentsForMembers>>;

interface TrackedSpan {
  event: { outcome: string };
  error?: { type: string };
  labels?: Record<string, unknown>;
  numeric_labels?: Record<string, unknown>;
}

interface MockedMetrics {
  tracked: (_name: string) => TrackedSpan[];
}

/** A span as a test pins it: its outcome, the type of its error when it failed, and its attributes. */
type Span = Record<string, unknown>;

/** How Stripe answers a request it fails: a status and a body, or an error before any response. */
type StripeFailure = readonly [number, object] | NodeJS.ErrnoException;

interface StripePrice {
  id: string;
  product: string;
  unit_amount: number;
}

/** A Stripe event to deliver, and how: at another API version, or signed with another secret. */
interface Delivery {
  type: string;
  object: object;
  apiVersion?: string;
  secret?: string;
}

/** Everything a delivery of an event does that a caller depends on. */
interface Outcome {
  /**
   * The HTTP status Ghost responds with to each delivery, which decides whether Stripe retries.
   * Ghost passes a delivery's error to Sentry only when its `stripe.webhook` span fails, and logs
   * a delivery it refuses.
   */
  status: number;
  /**
   * What Ghost writes: `'nothing'`, checked against every table and every object Stripe holds
   * after each delivery, or a check of what it wrote, run after each delivery.
   */
  writes: 'nothing' | ((attempt: number) => Promise<void>);
  /** The `stripe.webhook` span each delivery records. */
  webhook: Span;
  /** The `stripe_checkout.complete` span each delivery records, or `null` when it records none. */
  checkout: Span | null;
  /** How many times the event is delivered: 2 pins what Stripe's retry of a failed event does. */
  attempts?: 1 | 2;
}

/** A case whose event writes nothing: the event to send, set up as the case needs, and what it does. */
interface NothingWritten extends Omit<Outcome, 'writes'> {
  name: string;
  event: () => Delivery | Promise<Delivery>;
}

/** The Stripe product of the paid tier in the members fixtures, and its monthly USD price. */
const FIXTURE_PRODUCT = '109c85c734fb9992e7bc30a26af66c22f5c94d8dc62e0a33cb797be902c06b2d';
const FIXTURE_PRICE = '173e16a1fffa7d232b398e4a9b08d266a456ae8f3d23e5f11cc608ced6730b12';

/**
 * A buyer's name longer than the 191 characters Ghost stores, as Stripe accepts, and the name
 * Ghost saves for it: its first 191 characters. The cut falls on an emoji, which counts as one
 * character and is kept whole.
 */
const LONG_NAME = `${'x'.repeat(190)}${'🙂'.repeat(10)}`;
const FITTED_NAME = `${'x'.repeat(190)}🙂`;

/** Stripe's error responses, as Stripe returns them for each failure seen in production. */
const STRIPE: Record<'accessRevoked' | 'permissionRevoked' | 'locked', StripeFailure> = {
  accessRevoked: [
    401,
    {
      error: {
        type: 'invalid_request_error',
        code: 'platform_api_key_expired',
        message: 'Expired API Key provided: sk_live_***. Platform access may have been revoked.',
      },
    },
  ],
  permissionRevoked: [
    403,
    {
      error: {
        type: 'invalid_request_error',
        message:
          'The provided key does not have access to account acct_*** (or that account does not exist). Application access may have been revoked.',
      },
    },
  ],
  locked: [
    429,
    {
      error: {
        type: 'invalid_request_error',
        code: 'lock_timeout',
        message:
          'This object cannot be accessed right now because another API request or Stripe process is currently accessing it.',
      },
    },
  ],
};

/** Signs events as Stripe does. The client is only used for signing, so it never makes a request. */
const signer = new Stripe('sk_test_signing_only', { apiVersion: '2020-08-27' }).webhooks;

function stripeId(prefix: string) {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}

function now() {
  return Math.floor(Date.now() / 1000);
}

/** A span that succeeded with `labels`, or failed with an `error` of that type. */
function span(labels: Span, error?: string): Span {
  return error ? { outcome: 'failure', error, ...labels } : { outcome: 'success', ...labels };
}

/** A completed checkout's span, which records whether it asked for a shipping address or a phone. */
function checkoutSpan(labels: Span, error?: string): Span {
  return span({ ...labels, shipping: 'none', phone: 'none' }, error);
}

/** What a failed span records about its failure: why it failed, and who can fix it. */
function failedBecause(reason: FailureReason, owner: Owner): Span {
  return { result: 'failed', reason, owner };
}

/**
 * What a span records about the webhook refusing an event, which the publisher's setup caused:
 * why, and on the `stripe.webhook` span, whether Ghost asked Stripe to send the event again.
 */
function refusedBecause(reason: WebhookRefusalReason, retry?: boolean): Span {
  return {
    result: 'refused',
    reason,
    owner: 'site',
    ...(retry === undefined ? {} : { retry }),
  };
}

function spansOf(metrics: MockedMetrics, name: string): Span[] {
  return metrics.tracked(name).map(({ event, error, labels }) => ({
    outcome: event.outcome,
    ...(error ? { error: error.type } : {}),
    ...labels,
  }));
}

describe('Stripe webhook outcomes', function () {
  const { stripeMocker } = mockManager;
  let membersAgent: Agents['membersAgent'];
  let adminAgent: Agents['adminAgent'];
  let metrics: MockedMetrics;
  let mail: { getSentEmail(index: number): { to?: string; subject?: string } | undefined };
  /** What the webhook passes to Sentry. */
  let reported: { callCount: number; args: unknown[][] };
  /** What Ghost logs as warnings. */
  let warned: { args: unknown[][] };

  /** The lines Ghost logged for the webhook refusing a delivery. */
  function refusalLines() {
    return warned.args.filter(([fields]) => RefusalLine.safeParse(fields).success);
  }

  /** Makes Stripe fail every request, or only those for one object, with `reply`. */
  function stripeFails(reply: StripeFailure, only?: { resource: string; id: string }) {
    stripeMocker.failures.push({ ...only, reply });
  }

  /** A Stripe price, which Stripe holds from now on. The fixture tier's own price by default. */
  function priceFor(
    product = FIXTURE_PRODUCT,
    id = product === FIXTURE_PRODUCT ? FIXTURE_PRICE : stripeId('price'),
  ): StripePrice {
    const existing = stripeMocker.prices.find((price: StripePrice) => price.id === id);
    if (existing) {
      return existing;
    }
    const price = {
      id,
      object: 'price',
      product,
      active: true,
      nickname: 'Monthly',
      currency: 'usd',
      unit_amount: 500,
      type: 'recurring',
      recurring: { interval: 'month' },
    };
    stripeMocker.prices.push(price);
    if (!stripeMocker.products.some((known: { id: string }) => known.id === product)) {
      stripeMocker.products.push({ id: product, object: 'product', name: 'A tier', active: true });
    }
    return price;
  }

  /**
   * A Stripe subscription, by default to the fixture tier's monthly price, as Stripe returns it at
   * Ghost's API version. Stripe holds it from now on.
   */
  function subscriptionFor(
    customerId: string,
    {
      prices = [priceFor()],
      discount = null,
    }: { prices?: StripePrice[]; discount?: object | null } = {},
  ) {
    const subscription = {
      id: stripeId('sub'),
      object: 'subscription',
      customer: customerId,
      status: 'active',
      items: {
        object: 'list',
        data: prices.map((price) => ({ id: stripeId('si'), object: 'subscription_item', price })),
      },
      plan:
        prices.length === 1
          ? {
              id: prices[0].id,
              object: 'plan',
              product: prices[0].product,
              amount: prices[0].unit_amount,
              currency: 'usd',
              interval: 'month',
              nickname: 'Monthly',
            }
          : null,
      start_date: now(),
      current_period_end: now() + 60 * 60 * 24 * 31,
      cancel_at_period_end: false,
      canceled_at: null,
      trial_start: null,
      trial_end: null,
      default_payment_method: null,
      discount,
      metadata: {},
    };
    stripeMocker.subscriptions.push(subscription);
    return subscription;
  }

  /**
   * A new Stripe customer with one subscription to the fixture tier, both of which Stripe holds.
   * With a `cardholder`, the subscription is paid by a card in that name, which the customer lists
   * expanded, as Ghost fetches it.
   */
  function stripeCustomer({
    email = `${stripeId('buyer')}@example.com`,
    name = 'Checkout Buyer',
    cardholder,
  }: { email?: string; name?: string; cardholder?: string } = {}) {
    const id = stripeId('cus');
    const subscription = subscriptionFor(id);
    const listed = cardholder
      ? {
          ...subscription,
          default_payment_method: {
            id: stripeId('pm'),
            object: 'payment_method',
            type: 'card',
            billing_details: { name: cardholder, email: null, phone: null, address: null },
            card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2034, country: 'GB' },
          },
        }
      : subscription;
    const customer = {
      id,
      object: 'customer',
      email,
      name,
      subscriptions: { object: 'list', data: [listed] },
    };
    stripeMocker.customers.push(customer);
    return { customer, subscription };
  }

  /** Adds a subscription to a customer Stripe holds, as Stripe lists it on the customer. */
  function addSubscription(
    customer: { id: string; subscriptions: { data: object[] } },
    options: Parameters<typeof subscriptionFor>[1] = {},
  ) {
    const subscription = subscriptionFor(customer.id, options);
    customer.subscriptions.data.push(subscription);
    return subscription;
  }

  /** A completed subscription checkout, as Stripe sends one at Ghost's API version. */
  function subscriptionCheckout(
    {
      customer,
      subscription,
    }: { customer: { id: string; email: string; name: string }; subscription: { id: string } },
    metadata: Record<string, string> = {},
  ) {
    return {
      id: stripeId('cs'),
      object: 'checkout.session',
      mode: 'subscription',
      status: 'complete',
      payment_status: 'paid',
      created: now(),
      expires_at: now() + 60 * 60 * 24,
      livemode: false,
      amount_subtotal: 500,
      amount_total: 500,
      currency: 'usd',
      customer: customer.id,
      customer_email: null,
      customer_details: {
        email: customer.email,
        name: customer.name,
        phone: null,
        address: null,
        tax_exempt: 'none',
        tax_ids: [],
      },
      subscription: subscription.id,
      payment_intent: null,
      setup_intent: null,
      payment_link: null,
      shipping: null,
      custom_fields: [],
      metadata,
    };
  }

  /** A completed one-off payment checkout, such as a gift or a donation, at Ghost's API version. */
  function paymentCheckout({
    paymentStatus = 'paid',
    metadata = {},
    amount = 1200,
    email = `${stripeId('payer')}@example.com`,
    name = 'Payer',
    id = stripeId('cs'),
    customer = null,
    customFields = [],
  }: {
    paymentStatus?: 'paid' | 'unpaid';
    metadata?: Record<string, string>;
    amount?: number;
    email?: string;
    name?: string;
    id?: string;
    customer?: string | null;
    customFields?: object[];
  } = {}) {
    return {
      id,
      object: 'checkout.session',
      mode: 'payment',
      status: 'complete',
      payment_status: paymentStatus,
      created: now(),
      livemode: false,
      amount_subtotal: amount,
      amount_total: amount,
      currency: 'usd',
      customer,
      customer_email: email,
      customer_details: {
        email,
        name,
        phone: null,
        address: null,
        tax_exempt: 'none',
        tax_ids: [],
      },
      payment_intent: stripeId('pi'),
      setup_intent: null,
      subscription: null,
      payment_link: null,
      shipping: null,
      custom_fields: customFields,
      metadata,
    };
  }

  /**
   * The custom field Ghost adds to a donation's checkout for a message, as Stripe sends it once the
   * donor has filled it in, or with a null value when they left it empty.
   */
  function donationMessage(value: string | null) {
    return {
      key: 'donation_message',
      label: { type: 'custom', custom: 'Add a personal note' },
      optional: true,
      type: 'text',
      text: { maximum_length: null, minimum_length: null, value },
    };
  }

  /**
   * A completed card update, as Stripe sends one for the session Ghost creates: Ghost names the
   * member's Stripe customer only in the setup intent's metadata, so the session has no customer.
   * Setup intents from older Ghost versions also name the subscription the card is for, and a
   * setup intent Ghost didn't create, with a null `customerId`, names no customer.
   */
  function cardUpdateCheckout(
    customerId: string | null,
    { last4 = '1881', subscriptionId }: { last4?: string; subscriptionId?: string } = {},
  ) {
    const paymentMethod = {
      id: stripeId('pm'),
      object: 'payment_method',
      type: 'card',
      customer: null,
      billing_details: { name: 'Card Holder', email: null, phone: null, address: null },
      card: { brand: 'visa', last4, exp_month: 12, exp_year: 2034, country: 'GB' },
    };
    const setupIntent = {
      id: stripeId('seti'),
      object: 'setup_intent',
      status: 'succeeded',
      payment_method: paymentMethod.id,
      metadata: {
        ...(customerId ? { customer_id: customerId } : {}),
        ...(subscriptionId ? { subscription_id: subscriptionId } : {}),
      },
    };
    stripeMocker.paymentMethods.push(paymentMethod);
    stripeMocker.setupIntents.push(setupIntent);
    return {
      paymentMethod,
      session: {
        id: stripeId('cs'),
        object: 'checkout.session',
        mode: 'setup',
        status: 'complete',
        payment_status: 'no_payment_required',
        created: now(),
        livemode: false,
        customer: null,
        customer_email: 'buyer@example.com',
        setup_intent: setupIntent.id,
        subscription: null,
        payment_intent: null,
        metadata: {},
      },
    };
  }

  /**
   * An invoice paid for less than the 500 price, as after a discount, so a test can tell which of
   * the two Ghost records. It's a renewal's invoice unless `billingReason` says otherwise, such as
   * `subscription_create` for a subscription's first invoice.
   */
  function invoiceFor(
    subscription: { id: string; customer: string },
    {
      amountPaid = 375,
      billingReason = 'subscription_cycle',
    }: { amountPaid?: number; billingReason?: string } = {},
  ) {
    return {
      id: stripeId('in'),
      object: 'invoice',
      customer: subscription.customer,
      subscription: subscription.id,
      paid: true,
      status: 'paid',
      billing_reason: billingReason,
      amount_due: amountPaid,
      amount_paid: amountPaid,
      currency: 'usd',
    };
  }

  /** A Stripe event, serialized as Stripe sends it, so the same event can be delivered again. */
  function eventOf(
    type: string,
    object: object,
    {
      apiVersion = StripeAPI.API_VERSION,
      id = stripeId('evt'),
      created = now(),
    }: { apiVersion?: string; id?: string; created?: number } = {},
  ) {
    return JSON.stringify({
      id,
      object: 'event',
      type,
      api_version: apiVersion,
      created,
      data: { object },
    });
  }

  /**
   * Delivers a serialized event to the webhook, signed at the time of delivery as Stripe signs
   * each attempt, and returns the HTTP status Ghost responded with. It's signed with the site's
   * webhook secret unless another `secret` is given.
   */
  async function deliver(
    payload: string,
    { secret = process.env.WEBHOOK_SECRET ?? '' }: { secret?: string } = {},
  ): Promise<number> {
    const { statusCode } = await membersAgent
      .post('/webhooks/stripe/')
      .body(payload)
      .header('content-type', 'application/json')
      .header('stripe-signature', signer.generateTestHeaderString({ payload, secret }));
    return statusCode;
  }

  /** Sends a new signed Stripe event to the webhook and returns the HTTP status Ghost responded with. */
  async function send(type: string, object: object) {
    return await deliver(eventOf(type, object));
  }

  /**
   * Everything the webhook can write: every row of every table, and every object Stripe holds. A
   * test that pins "nothing written" compares it before and after, so a changed row counts as a
   * write as much as a new one.
   */
  async function everythingWritten() {
    const rows: Record<string, unknown[]> = {};
    for (const [table, columns] of Object.entries(tables)) {
      rows[table] = await db
        .knex(table)
        .select('*')
        .orderBy(Object.keys(columns as object)[0]);
    }
    const {
      customers,
      subscriptions,
      paymentMethods,
      setupIntents,
      coupons,
      prices,
      products,
      checkoutSessions,
    } = stripeMocker;
    return {
      rows,
      stripe: structuredClone({
        customers,
        subscriptions,
        paymentMethods,
        setupIntents,
        coupons,
        prices,
        products,
        checkoutSessions,
      }),
    };
  }

  /**
   * Delivers a Stripe event, `attempts` times when Ghost fails it, and pins every outcome of each
   * delivery: the status, what Ghost wrote, and the spans it recorded.
   */
  async function pinOutcome({ type, object, apiVersion, secret }: Delivery, outcome: Outcome) {
    const payload = eventOf(type, object, { apiVersion });
    const attempts = outcome.attempts ?? 1;
    const before = outcome.writes === 'nothing' ? await everythingWritten() : null;
    const earlierWebhookSpans = spansOf(metrics, 'stripe.webhook').length;
    const earlierCheckoutSpans = spansOf(metrics, 'stripe_checkout.complete').length;
    const earlierReports = reported.callCount;
    const earlierRefusalLines = refusalLines().length;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      assert.equal(await deliver(payload, { secret }), outcome.status, `attempt ${attempt}`);
      if (outcome.writes === 'nothing') {
        assert.deepEqual(await everythingWritten(), before, `attempt ${attempt} wrote something`);
      } else {
        await outcome.writes(attempt);
      }
    }

    assert.deepEqual(
      spansOf(metrics, 'stripe.webhook')
        .slice(earlierWebhookSpans)
        .map(({ event_id: _eventId, ...recorded }) => recorded),
      Array(attempts).fill(outcome.webhook),
    );
    assert.deepEqual(
      spansOf(metrics, 'stripe_checkout.complete').slice(earlierCheckoutSpans),
      outcome.checkout ? Array(attempts).fill(outcome.checkout) : [],
    );
    const reports = reported.args.slice(earlierReports);
    const { reason, owner } = outcome.webhook;
    assert.deepEqual(
      reports.map(([, context]) => context),
      outcome.webhook.outcome === 'failure'
        ? Array(attempts).fill({ tags: { reason, owner } })
        : [],
      'deliveries passed to Sentry',
    );
    // Each one the error Ghost reads from what was thrown, such as a model's first validation error.
    assert.ok(reports.every(([err]) => err instanceof Error));
    assert.equal(
      refusalLines().length - earlierRefusalLines,
      outcome.webhook.result === 'refused' ? attempts : 0,
      'refusals logged',
    );
  }

  /** Pins each case, all of which write nothing. */
  function itWritesNothing(cases: NothingWritten[]) {
    // Named with `%s`, as Vitest quotes and shortens a name it reads from an object with `$name`.
    it.each(cases.map((testCase) => [testCase.name, testCase] as const))(
      '%s, and writes nothing',
      async (_name, { event, name: _caseName, ...outcome }) => {
        await pinOutcome(await event(), { ...outcome, writes: 'nothing' });
      },
    );
  }

  /**
   * A paid member, created by a completed checkout with `metadata` for the buyer's Stripe customer
   * `bought`, a new one by default, whose customer and subscription Stripe holds.
   */
  async function paidMember(
    metadata: Record<string, string> = {},
    bought: ReturnType<typeof stripeCustomer> = stripeCustomer(),
  ) {
    assert.equal(
      await send('checkout.session.completed', subscriptionCheckout(bought, metadata)),
      200,
    );
    // The checkout starts the buyer's signup email without waiting for it, and the new member's
    // events run after it commits. Wait for both, while this test's mocks still catch them.
    await DomainEvents.allSettled();
    await mockManager.assert.sentEmailEventually({
      to: bought.customer.email,
      subject: /Thank you for signing up/,
    });
    return bought;
  }

  async function memberByEmail(email: string) {
    return await models.Member.findOne({ email }, { withRelated: ['stripeCustomers'] });
  }

  /** A subscription as Stripe holds it now. */
  function heldSubscription(subscriptionId: string) {
    return stripeMocker.subscriptions.find((held: { id: string }) => held.id === subscriptionId);
  }

  async function linkedSubscription(subscriptionId: string) {
    return await db
      .knex('members_stripe_customers_subscriptions')
      .where({ subscription_id: subscriptionId })
      .first();
  }

  async function paymentsOf(
    customerId: string,
  ): Promise<{ id: string; amount: number; currency: string }[]> {
    const { member_id: memberId } = await db
      .knex('members_stripe_customers')
      .where({ customer_id: customerId })
      .first();
    return await db.knex('members_payment_events').where({ member_id: memberId });
  }

  /** The amount and currency of each payment event recorded for the customer since `before`. */
  async function paymentsAddedSince(customerId: string, before: { id: string }[]) {
    return (await paymentsOf(customerId))
      .filter(({ id }) => !before.some((payment) => payment.id === id))
      .map(({ amount, currency }) => ({ amount, currency }));
  }

  async function donationsRecorded(): Promise<{ id: string; amount: number; currency: string }[]> {
    return await db.knex('donation_payment_events').select('id', 'amount', 'currency');
  }

  /** The amount and currency of each donation recorded since `before`. */
  async function donationsAddedSince(before: { id: string }[]) {
    return (await donationsRecorded())
      .filter(({ id }) => !before.some((donation) => donation.id === id))
      .map(({ amount, currency }) => ({ amount, currency }));
  }

  /**
   * Starts a checkout of the fixture tier through the members API, and returns the Checkout
   * session Ghost created: its id, and its metadata as Stripe sends it back, with every value a
   * string.
   */
  async function startCheckout(body: Record<string, unknown>) {
    const tier = await models.Product.findOne({ type: 'paid' }, { require: true });
    await membersAgent
      .post('/api/create-stripe-checkout-session/')
      .body({ tierId: tier.id, cadence: 'month', metadata: {}, ...body })
      .expectStatus(200);
    const started = stripeMocker.checkoutSessions[stripeMocker.checkoutSessions.length - 1];
    const metadata: Record<string, string> = Object.fromEntries(
      Object.entries(started.metadata ?? {}).map(([key, value]) => [key, String(value)]),
    );
    return { sessionId: String(started.id), metadata };
  }

  /** Starts a gift checkout through the members API, which Ghost records as a pending gift. */
  async function startGiftCheckout() {
    const { sessionId, metadata } = await startCheckout({
      type: 'gift',
      customerEmail: 'gift-buyer@example.com',
    });
    return { sessionId, giftId: metadata.ghost_gift_id };
  }

  async function giftStatus(giftId: string) {
    return (await models.Gift.findOne({ id: giftId }, { require: true })).get('status');
  }

  /** Puts `customerIds` on the webhook's ignore list until `restoreIgnoreList` runs. */
  function ignoreCustomers(customerIds: string[]) {
    const stripeService = require('../../../core/server/services/stripe');
    stripeService.webhookController.configure({ webhookCustomerIgnoreList: customerIds });
  }

  /** Restores the ignore list the site was configured with. */
  function restoreIgnoreList() {
    const configured = config.get('stripeWebhookCustomerIgnoreList');
    // Read as boot reads it: each ID trimmed, empty ones dropped.
    ignoreCustomers(
      Array.isArray(configured)
        ? configured.map((id: unknown) => String(id).trim()).filter(Boolean)
        : [],
    );
  }

  beforeAll(async function () {
    const agents: Agents = await agentProvider.getAgentsForMembers();
    membersAgent = agents.membersAgent;
    adminAgent = agents.adminAgent;
    await fixtureManager.init('members');
    await adminAgent.loginAsOwner();
  });

  beforeEach(function () {
    mail = mockManager.mockMail();
    metrics = mockManager.mockMetrics();
    mockManager.mockStripe();
    reported = sinon.stub(sentry, 'captureException');
    warned = sinon.spy(logging, 'warn');
  });

  afterEach(async function () {
    // Work the webhook leaves running, such as a new member's events, finishes while this test's
    // mocks still catch it.
    await DomainEvents.allSettled();
    mockManager.restore();
  });

  describe('Requests Ghost can’t verify', function () {
    it.each([
      ['without a signature', undefined],
      ['with an empty signature', ''],
    ])(
      'responds with 400 to a request %s, and records nothing',
      async function (_request, signature) {
        const request = membersAgent.post('/webhooks/stripe/').body({ fake: 'data' });
        await (
          signature === undefined ? request : request.header('stripe-signature', signature)
        ).expectStatus(400);

        assert.deepEqual(spansOf(metrics, 'stripe.webhook'), []);
      },
    );

    it('responds with 401 when the signature header is malformed, and records it as refused', async function () {
      await membersAgent
        .post('/webhooks/stripe/')
        .body({ fake: 'data' })
        .header('stripe-signature', 'dodgy')
        .expectStatus(401);

      assert.deepEqual(spansOf(metrics, 'stripe.webhook'), [
        span(refusedBecause('signature_mismatch', true)),
      ]);
    });

    itWritesNothing([
      {
        name: 'responds with 401 when the signature does not match the site’s webhook secret, so Stripe retries, as the site’s secret can be put right',
        event: () => ({
          type: 'checkout.session.completed',
          object: subscriptionCheckout(stripeCustomer()),
          secret: 'whsec_of_another_endpoint',
        }),
        status: 401,
        webhook: span(refusedBecause('signature_mismatch', true)),
        checkout: null,
      },
    ]);

    it('responds with 401 and passes the error to Sentry when Ghost can’t check the signature', async function () {
      // As when Ghost clears its Stripe client while disconnecting from Stripe.
      const stripeService = require('../../../core/server/services/stripe');
      sinon
        .stub(stripeService.webhookManager, 'parseWebhook')
        .rejects(new TypeError("Cannot read properties of null (reading 'webhooks')"));

      await pinOutcome(
        { type: 'customer.subscription.updated', object: subscriptionFor(stripeId('cus')) },
        {
          status: 401,
          writes: 'nothing',
          webhook: span(failedBecause('unclassified', 'ghost'), 'UnauthorizedError'),
          checkout: null,
        },
      );
    });

    it('responds with 401 and writes nothing when the site has no webhook secret', async function () {
      // There's no way to remove the secret from a running site but to clear it on the service.
      const stripeService = require('../../../core/server/services/stripe');
      const secret = stripeService.webhookManager.webhookSecret;
      stripeService.webhookManager.webhookSecret = null;
      try {
        await pinOutcome(
          { type: 'customer.subscription.updated', object: subscriptionFor(stripeId('cus')) },
          {
            status: 401,
            writes: 'nothing',
            webhook: span(refusedBecause('webhook_secret_missing', true)),
            checkout: null,
          },
        );
      } finally {
        stripeService.webhookManager.webhookSecret = secret;
      }
    });
  });

  describe('Events Ghost ignores', function () {
    itWritesNothing([
      {
        name: 'responds with 200 to an event type it has no handler for',
        event: () => ({ type: 'product.created', object: { id: stripeId('prod') } }),
        status: 200,
        webhook: span({
          type: 'product.created',
          kind: 'ignored',
          result: 'ignored',
          reason: 'unhandled_type',
        }),
        checkout: null,
      },
    ]);

    it('responds with 200 and writes nothing for a subscription update for a member’s customer on the ignore list, and records it as ignored', async function () {
      const { customer } = await paidMember();
      ignoreCustomers([customer.id]);
      try {
        await pinOutcome(
          { type: 'customer.subscription.updated', object: addSubscription(customer) },
          {
            status: 200,
            writes: 'nothing',
            webhook: span({
              type: 'customer.subscription.updated',
              kind: 'ignored',
              result: 'ignored',
              reason: 'listed_customer',
            }),
            checkout: null,
          },
        );
      } finally {
        restoreIgnoreList();
      }
    });

    it('still ends the subscription of a customer on the ignore list when Stripe deletes it, as only updates are ignored', async function () {
      const bought = await paidMember();
      ignoreCustomers([bought.customer.id]);
      try {
        Object.assign(bought.subscription, { status: 'canceled', canceled_at: now() });

        await pinOutcome(
          { type: 'customer.subscription.deleted', object: bought.subscription },
          {
            status: 200,
            writes: async () => {
              assert.equal((await memberByEmail(bought.customer.email)).get('status'), 'free');
            },
            webhook: span({
              type: 'customer.subscription.deleted',
              kind: 'subscription',
              result: 'handled',
            }),
            checkout: null,
          },
        );
      } finally {
        restoreIgnoreList();
      }
    });
  });

  describe('checkout.session.completed', function () {
    const completed = 'checkout.session.completed';

    it('creates a paid member for the buyer and sends them the signup email', async function () {
      const bought = stripeCustomer();

      await pinOutcome(
        { type: completed, object: subscriptionCheckout(bought) },
        {
          status: 200,
          writes: async () => {
            // The webhook starts the signup email without waiting for it. Wait for it before
            // anything else can fail the test, while this test's mail mock still catches it.
            await DomainEvents.allSettled();
            await mockManager.assert.sentEmailEventually({
              to: bought.customer.email,
              subject: /Thank you for signing up/,
            });
            assert.equal((await memberByEmail(bought.customer.email)).get('status'), 'paid');
            assert.equal((await linkedSubscription(bought.subscription.id)).status, 'active');
          },
          webhook: span({ type: completed, kind: 'subscription_checkout', result: 'handled' }),
          checkout: checkoutSpan({
            type: 'subscription',
            signup: 'none',
            member: 'new',
            result: 'handled',
          }),
        },
      );
    });

    describe('the signup email, which signs a new paid member in', function () {
      /** How many signup emails have been sent to `email`. */
      function signupEmailsTo(email: string) {
        const sent = [];
        for (let index = 0; mail.getSentEmail(index); index += 1) {
          sent.push(mail.getSentEmail(index));
        }
        return sent.filter(
          (message) =>
            message?.to === email && /Thank you for signing up/.test(message.subject ?? ''),
        ).length;
      }

      /** Turns on the site's welcome email for new paid members, and returns what turns it off. */
      async function paidWelcomeEmailOn() {
        const design = await models.EmailDesignSetting.findOne(
          { slug: 'default-automated-email' },
          { require: true },
        );
        const automation = await models.Automation.add({
          name: 'Paid welcome email',
          slug: 'member-welcome-email-paid',
          status: 'active',
        });
        await models.WelcomeEmailAutomatedEmail.add({
          welcome_email_automation_id: automation.id,
          delay_days: 0,
          subject: 'Welcome to the paid tier!',
          lexical: JSON.stringify({
            root: { children: [{ type: 'paragraph', children: [{ text: 'Welcome' }] }] },
          }),
          email_design_setting_id: design.id,
        });
        return async () => {
          // The welcome emails it started finish first, while this test's mocks still catch them.
          await DomainEvents.allSettled();
          await db
            .knex('welcome_email_automation_runs')
            .where({ welcome_email_automation_id: automation.id })
            .del();
          await models.Automation.destroy({ id: automation.id });
        };
      }

      // Portal marks an upgrade with `checkoutType`, and Ghost sets `ghostSignupContext` to how
      // the buyer can sign in once they've paid. The paid welcome email greets a buyer who can
      // already sign in in place of the signup email.
      const cases: {
        upgrade: boolean;
        context: string | undefined;
        welcomeEmail: boolean;
        sent: boolean;
      }[] = [
        { upgrade: false, context: 'needs_magic_link_email', welcomeEmail: false, sent: true },
        { upgrade: false, context: 'needs_magic_link_email', welcomeEmail: true, sent: true },
        { upgrade: false, context: 'has_precheckout_magic_link', welcomeEmail: false, sent: true },
        { upgrade: false, context: 'has_precheckout_magic_link', welcomeEmail: true, sent: false },
        { upgrade: false, context: 'already_authenticated', welcomeEmail: false, sent: true },
        { upgrade: false, context: 'already_authenticated', welcomeEmail: true, sent: false },
        { upgrade: false, context: undefined, welcomeEmail: false, sent: true },
        { upgrade: false, context: undefined, welcomeEmail: true, sent: true },
        { upgrade: true, context: 'needs_magic_link_email', welcomeEmail: false, sent: true },
        { upgrade: true, context: 'needs_magic_link_email', welcomeEmail: true, sent: true },
        { upgrade: true, context: 'has_precheckout_magic_link', welcomeEmail: false, sent: false },
        { upgrade: true, context: 'has_precheckout_magic_link', welcomeEmail: true, sent: false },
        { upgrade: true, context: 'already_authenticated', welcomeEmail: false, sent: false },
        { upgrade: true, context: 'already_authenticated', welcomeEmail: true, sent: false },
        { upgrade: true, context: undefined, welcomeEmail: false, sent: false },
        { upgrade: true, context: undefined, welcomeEmail: true, sent: false },
      ];

      it.each(
        cases.map(
          (testCase) =>
            [
              `${testCase.sent ? 'sends' : 'doesn’t send'} it for ${testCase.upgrade ? 'an upgrade' : 'a signup'} with ${testCase.context ?? 'no signup context'} while the paid welcome email is ${testCase.welcomeEmail ? 'on' : 'off'}`,
              testCase,
            ] as const,
        ),
      )('%s', async (_name, { upgrade, context, welcomeEmail, sent }) => {
        const email = `${stripeId('buyer')}@example.com`;
        if (upgrade) {
          // A member who signed up before the checkout started, which Ghost compares to the
          // second.
          const membersService = require('../../../core/server/services/members');
          await membersService.api.members.create({ email });
          await db
            .knex('members')
            .where({ email })
            .update({ created_at: new Date(Date.now() - 60 * 1000) });
        }
        const turnOff = welcomeEmail ? await paidWelcomeEmailOn() : async () => {};
        try {
          const metadata: Record<string, string> = {
            ...(upgrade ? { checkoutType: 'upgrade' } : {}),
            ...(context ? { ghostSignupContext: context } : {}),
          };
          assert.equal(
            await send(completed, subscriptionCheckout(stripeCustomer({ email }), metadata)),
            200,
          );

          if (sent) {
            await mockManager.assert.sentEmailEventually({
              to: email,
              subject: /Thank you for signing up/,
            });
          } else {
            // The webhook starts the signup email without waiting for it. Another buyer's,
            // started once this webhook has responded, arrives after this one would have.
            await paidMember();
          }
          assert.equal(signupEmailsTo(email), sent ? 1 : 0);
        } finally {
          await turnOff();
        }
      });
    });

    itWritesNothing([
      {
        // Saving the member tries to create the newsletters it names. Their validation fails with
        // an array of ValidationErrors, which Ghost reads as its first error.
        name: 'responds with 422 on every attempt when the checkout’s metadata has newsletters this site doesn’t have, as a checkout another site created before sites recorded their checkouts does',
        event: () => ({
          type: completed,
          object: subscriptionCheckout(stripeCustomer(), {
            newsletters: JSON.stringify([{ id: 'a00000000000000000000001' }]),
          }),
        }),
        attempts: 2,
        status: 422,
        webhook: span(
          {
            type: completed,
            kind: 'subscription_checkout',
            ...failedBecause('unclassified', 'ghost'),
          },
          'ValidationError',
        ),
        checkout: checkoutSpan(
          {
            type: 'subscription',
            signup: 'none',
            member: 'new',
            ...failedBecause('unclassified', 'ghost'),
          },
          'ValidationError',
        ),
      },
      {
        name: 'responds with 422 when the buyer’s email is invalid',
        event: () => ({
          type: completed,
          object: subscriptionCheckout(stripeCustomer({ email: 'not an email@example' })),
        }),
        status: 422,
        webhook: span(
          {
            type: completed,
            kind: 'subscription_checkout',
            ...failedBecause('unclassified', 'ghost'),
          },
          'ValidationError',
        ),
        checkout: checkoutSpan(
          {
            type: 'subscription',
            signup: 'none',
            member: 'new',
            ...failedBecause('unclassified', 'ghost'),
          },
          'ValidationError',
        ),
      },
      ...(
        [
          [
            'responds with 200 when Stripe no longer has the buyer’s customer, as when it was deleted after the checkout, as a deleted customer never comes back',
            ({ id }: { id: string }) => ({ id, object: 'customer', deleted: true }),
            { status: 200, attempts: 1, retry: false },
          ],
          [
            'responds with 422 on every attempt when the buyer’s customer no longer has an email address, as the publisher can give it one in Stripe',
            (customer: object) => ({ ...customer, email: null }),
            { status: 422, attempts: 2, retry: true },
          ],
        ] as const
      ).map(([name, heldAs, { status, attempts, retry }]): NothingWritten => ({
        name,
        event: () => {
          const bought = stripeCustomer();
          const held = stripeMocker.customers.findIndex(
            ({ id }: { id: string }) => id === bought.customer.id,
          );
          stripeMocker.customers[held] = heldAs(stripeMocker.customers[held]);
          return { type: completed, object: subscriptionCheckout(bought) };
        },
        attempts,
        status,
        webhook: span({
          type: completed,
          kind: 'subscription_checkout',
          ...refusedBecause('unusable_customer', retry),
        }),
        checkout: checkoutSpan({
          type: 'subscription',
          signup: 'none',
          ...refusedBecause('unusable_customer'),
        }),
      })),
      {
        name: 'responds with 429 when Stripe returns a lock timeout for the customer',
        event: () => {
          const bought = stripeCustomer();
          stripeFails(STRIPE.locked, { resource: 'customers', id: bought.customer.id });
          return { type: completed, object: subscriptionCheckout(bought) };
        },
        status: 429,
        webhook: span(
          {
            type: completed,
            kind: 'subscription_checkout',
            ...failedBecause('stripe_unavailable', 'dependency'),
          },
          'lock_timeout',
        ),
        checkout: checkoutSpan(
          {
            type: 'subscription',
            signup: 'none',
            ...failedBecause('stripe_unavailable', 'dependency'),
          },
          'lock_timeout',
        ),
      },
      {
        name: 'responds with 401 when the publisher has revoked Ghost’s access to their Stripe account, so Stripe retries, as the publisher can connect Stripe again',
        event: () => {
          const object = subscriptionCheckout(stripeCustomer());
          stripeFails(STRIPE.accessRevoked);
          return { type: completed, object };
        },
        status: 401,
        webhook: span({
          type: completed,
          kind: 'subscription_checkout',
          ...refusedBecause('stripe_access_revoked', true),
        }),
        checkout: checkoutSpan({
          type: 'subscription',
          signup: 'none',
          ...refusedBecause('stripe_access_revoked'),
        }),
      },
      {
        name: 'responds with 500 when Ghost cannot reach Stripe',
        event: () => {
          const object = subscriptionCheckout(stripeCustomer());
          stripeFails(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
          return { type: completed, object };
        },
        status: 500,
        webhook: span(
          {
            type: completed,
            kind: 'subscription_checkout',
            ...failedBecause('stripe_unavailable', 'dependency'),
          },
          'StripeConnectionError',
        ),
        checkout: checkoutSpan(
          {
            type: 'subscription',
            signup: 'none',
            ...failedBecause('stripe_unavailable', 'dependency'),
          },
          'StripeConnectionError',
        ),
      },
      {
        name: 'responds with 200 to a payment checkout that is neither a gift nor a donation, such as a Payment Link sale',
        event: () => ({ type: completed, object: paymentCheckout() }),
        status: 200,
        webhook: span({
          type: completed,
          kind: 'ignored',
          result: 'ignored',
          reason: 'not_a_ghost_checkout',
        }),
        checkout: null,
      },
      {
        name: 'responds with 200 to a checkout marked as both a gift and a donation',
        event: () => ({
          type: completed,
          object: paymentCheckout({ metadata: { ghost_donation: 'true', ghost_gift: 'true' } }),
        }),
        status: 200,
        webhook: span({
          type: completed,
          kind: 'ignored',
          result: 'ignored',
          reason: 'conflicting_checkout_markers',
        }),
        checkout: null,
      },
      {
        name: 'responds with 500 on every attempt to a checkout whose metadata Ghost can’t read',
        event: () => ({
          type: completed,
          object: { ...paymentCheckout(), metadata: 'not an object' },
        }),
        attempts: 2,
        status: 500,
        webhook: span(
          { type: completed, ...failedBecause('unreadable_stripe_event', 'ghost') },
          'STRIPE_WEBHOOK_UNREADABLE_EVENT',
        ),
        checkout: null,
      },
      {
        name: 'responds with 200 to a card update when no member has the Stripe customer',
        event: () => ({ type: completed, object: cardUpdateCheckout(stripeId('cus')).session }),
        status: 200,
        webhook: span({ type: completed, kind: 'card_update_checkout', result: 'handled' }),
        checkout: checkoutSpan({ type: 'setup', result: 'handled' }),
      },
      {
        name: 'responds with 200 to a card update whose setup intent Ghost didn’t create, such as another app’s on the same Stripe account, and records it as ignored rather than as a completed checkout',
        event: () => ({ type: completed, object: cardUpdateCheckout(null).session }),
        status: 200,
        webhook: span({
          type: completed,
          kind: 'card_update_checkout',
          result: 'ignored',
          reason: 'not_a_ghost_checkout',
        }),
        checkout: checkoutSpan({ result: 'ignored', reason: 'not_a_ghost_checkout' }),
      },
      ...(
        [
          ['without the donor’s email', null],
          ['whose donor’s email is blank', '  '],
        ] as const
      ).map(([which, email]): NothingWritten => ({
        name: `responds with 200 to a donation ${which} and without a Stripe customer, as the donor’s email comes from the event, which a retry sends unchanged`,
        event: () => {
          const object = paymentCheckout({ metadata: { ghost_donation: 'true' } });
          return {
            type: completed,
            object: { ...object, customer_details: { ...object.customer_details, email } },
          };
        },
        status: 200,
        webhook: span({
          type: completed,
          kind: 'donation_checkout',
          ...refusedBecause('unusable_customer', false),
        }),
        checkout: checkoutSpan({ type: 'donation', ...refusedBecause('unusable_customer') }),
      })),
      {
        name: 'responds with 422 on every attempt to a donation without the donor’s email from a Stripe customer no member has yet, as the member whose email Ghost would use can arrive',
        event: () => {
          const object = paymentCheckout({
            metadata: { ghost_donation: 'true' },
            customer: stripeId('cus'),
          });
          return {
            type: completed,
            object: { ...object, customer_details: { ...object.customer_details, email: null } },
          };
        },
        attempts: 2,
        status: 422,
        webhook: span({
          type: completed,
          kind: 'donation_checkout',
          ...refusedBecause('unusable_customer', true),
        }),
        checkout: checkoutSpan({ type: 'donation', ...refusedBecause('unusable_customer') }),
      },
      {
        name: 'responds with 500 on every attempt to a donation without fields Ghost reads',
        event: () => {
          const { currency: _currency, ...withoutCurrency } = paymentCheckout({
            metadata: { ghost_donation: 'true' },
          });
          return { type: completed, object: withoutCurrency };
        },
        attempts: 2,
        status: 500,
        webhook: span(
          { type: completed, ...failedBecause('unreadable_stripe_event', 'ghost') },
          'STRIPE_WEBHOOK_UNREADABLE_EVENT',
        ),
        checkout: null,
      },
      {
        name: 'responds with 200 and leaves a gift purchase pending when its payment hasn’t arrived yet',
        event: async () => {
          const { sessionId, giftId } = await startGiftCheckout();
          return {
            type: completed,
            object: paymentCheckout({
              id: sessionId,
              metadata: { ghost_gift_id: giftId },
              amount: 500,
              paymentStatus: 'unpaid',
            }),
          };
        },
        status: 200,
        webhook: span({
          type: completed,
          kind: 'ignored',
          result: 'ignored',
          reason: 'gift_not_paid',
        }),
        checkout: null,
      },
    ]);

    it.each([
      [
        500,
        'an offer this site doesn’t have, as a checkout another site created before sites recorded their checkouts can',
        'a00000000000000000000002',
        'ER_NO_REFERENCED_ROW_2',
      ],
      [422, 'an offer longer than an offer id', 'a'.repeat(25), 'ValidationError'],
    ])(
      'responds with %i on every attempt when the checkout’s metadata has %s, and leaves a free member with a Stripe customer but no subscription',
      async function (status, _metadata, offer, error) {
        const bought = stripeCustomer();
        let memberId: string | undefined;

        await pinOutcome(
          {
            type: completed,
            object: subscriptionCheckout(bought, { offer }),
          },
          {
            attempts: 2,
            status,
            writes: async () => {
              const member = await memberByEmail(bought.customer.email);
              assert.equal(member.get('status'), 'free');
              assert.deepEqual(
                member
                  .related('stripeCustomers')
                  .toJSON()
                  .map(({ customer_id }: { customer_id: string }) => customer_id),
                [bought.customer.id],
              );
              assert.equal(await linkedSubscription(bought.subscription.id), undefined);
              memberId ??= member.id;
              assert.equal(member.id, memberId);
            },
            webhook: span(
              {
                type: completed,
                kind: 'subscription_checkout',
                ...failedBecause('unclassified', 'ghost'),
              },
              error,
            ),
            checkout: checkoutSpan(
              {
                type: 'subscription',
                signup: 'none',
                member: 'new',
                ...failedBecause('unclassified', 'ghost'),
              },
              error,
            ),
          },
        );
      },
    );

    it('completes the checkout with the buyer’s names shortened to fit when they’re longer than Ghost stores', async function () {
      const bought = stripeCustomer({ name: LONG_NAME });

      await pinOutcome(
        { type: completed, object: subscriptionCheckout(bought, { name: LONG_NAME }) },
        {
          status: 200,
          writes: async () => {
            const member = await memberByEmail(bought.customer.email);
            assert.equal(member.get('status'), 'paid');
            assert.equal(member.get('name'), FITTED_NAME);
            assert.deepEqual(
              member
                .related('stripeCustomers')
                .toJSON()
                .map(({ customer_id, name }: { customer_id: string; name: string }) => ({
                  customer_id,
                  name,
                })),
              [{ customer_id: bought.customer.id, name: FITTED_NAME }],
            );
            assert.equal((await linkedSubscription(bought.subscription.id)).status, 'active');
          },
          webhook: span({ type: completed, kind: 'subscription_checkout', result: 'handled' }),
          checkout: checkoutSpan({
            type: 'subscription',
            signup: 'none',
            member: 'new',
            result: 'handled',
          }),
        },
      );
    });

    it('gives a signed-in member without a name the cardholder’s name, shortened to fit, when they upgrade', async function () {
      const email = `${stripeId('member')}@example.com`;
      const membersService = require('../../../core/server/services/members');
      await membersService.api.members.create({ email });
      // Signed up before the checkout started, which Ghost compares to the second.
      await db
        .knex('members')
        .where({ email })
        .update({ created_at: new Date(Date.now() - 60 * 1000) });
      const bought = stripeCustomer({ email, name: LONG_NAME, cardholder: LONG_NAME });

      await pinOutcome(
        {
          type: completed,
          object: subscriptionCheckout(bought, {
            checkoutType: 'upgrade',
            ghostSignupContext: 'already_authenticated',
          }),
        },
        {
          status: 200,
          writes: async () => {
            const member = await memberByEmail(email);
            assert.equal(member.get('status'), 'paid');
            assert.equal(member.get('name'), FITTED_NAME);
            assert.equal(member.related('stripeCustomers').first().get('name'), FITTED_NAME);
            assert.equal((await linkedSubscription(bought.subscription.id)).status, 'active');
          },
          webhook: span({ type: completed, kind: 'subscription_checkout', result: 'handled' }),
          checkout: checkoutSpan({
            type: 'subscription',
            signup: 'metadata',
            member: 'signed_in',
            result: 'handled',
          }),
        },
      );
    });

    it('names a new member with the name they gave the signup form over the cardholder’s, and with the cardholder’s when they gave none', async function () {
      const named = await paidMember(
        { name: 'Signup Name' },
        stripeCustomer({ cardholder: 'Card Holder' }),
      );
      const unnamed = await paidMember({ name: '' }, stripeCustomer({ cardholder: 'Card Holder' }));

      assert.equal((await memberByEmail(named.customer.email)).get('name'), 'Signup Name');
      assert.equal((await memberByEmail(unnamed.customer.email)).get('name'), 'Card Holder');
    });

    it('gives a new member the site’s default newsletters when Ghost can’t read the newsletters their checkout names', async function () {
      const newslettersOf = async (email: string) =>
        (await models.Member.findOne({ email }, { withRelated: ['newsletters'] }))
          .related('newsletters')
          .map(({ id }: { id: string }) => id)
          .sort();
      const unreadable = await paidMember({ newsletters: 'not JSON' });
      const unchosen = await paidMember();

      const defaults = await newslettersOf(unchosen.customer.email);
      assert.notDeepEqual(defaults, []);
      assert.deepEqual(await newslettersOf(unreadable.customer.email), defaults);
    });

    it('gives the cardholder’s name to a member that signing in after paying created before the checkout completed', async function () {
      const email = `${stripeId('member')}@example.com`;
      // Portal's success link is a signup magic link, which can create the member first.
      const membersService = require('../../../core/server/services/members');
      await membersService.api.members.create({ email });
      const bought = stripeCustomer({ email, cardholder: 'Card Holder' });
      const checkout = subscriptionCheckout(bought, {
        ghostSignupContext: 'has_precheckout_magic_link',
      });

      await pinOutcome(
        { type: completed, object: { ...checkout, created: now() - 60 } },
        {
          status: 200,
          writes: async () => {
            await DomainEvents.allSettled();
            await mockManager.assert.sentEmailEventually({
              to: email,
              subject: /Thank you for signing up/,
            });
            const member = await memberByEmail(email);
            assert.equal(member.get('status'), 'paid');
            assert.equal(member.get('name'), 'Card Holder');
          },
          webhook: span({ type: completed, kind: 'subscription_checkout', result: 'handled' }),
          checkout: checkoutSpan({
            type: 'subscription',
            signup: 'metadata',
            member: 'new',
            result: 'handled',
          }),
        },
      );
    });

    it('saves the new card on Stripe and on each of the member’s subscriptions when a member updates their card', async function () {
      const { customer, subscription } = await paidMember();
      const second = addSubscription(customer);
      assert.equal(await send('customer.subscription.updated', second), 200);
      const { paymentMethod, session } = cardUpdateCheckout(customer.id, { last4: '1881' });

      await pinOutcome(
        { type: completed, object: session },
        {
          status: 200,
          writes: async () => {
            assert.equal(paymentMethod.customer, customer.id);
            for (const { id } of [subscription, second]) {
              const onStripe = stripeMocker.subscriptions.find(
                (held: { id: string }) => held.id === id,
              );
              assert.equal(onStripe.default_payment_method, paymentMethod.id);
              assert.equal((await linkedSubscription(id)).default_payment_card_last4, '1881');
            }
          },
          webhook: span({ type: completed, kind: 'card_update_checkout', result: 'handled' }),
          checkout: checkoutSpan({ type: 'setup', result: 'handled' }),
        },
      );
    });

    it('leaves the card of a member’s canceled subscription as it was when they update their card', async function () {
      const { customer, subscription } = await paidMember();
      const canceled = addSubscription(customer);
      canceled.status = 'canceled';
      assert.equal(await send('customer.subscription.updated', canceled), 200);
      const { paymentMethod, session } = cardUpdateCheckout(customer.id, { last4: '1881' });

      await pinOutcome(
        { type: completed, object: session },
        {
          status: 200,
          writes: async () => {
            assert.equal(
              heldSubscription(subscription.id).default_payment_method,
              paymentMethod.id,
            );
            assert.equal(heldSubscription(canceled.id).default_payment_method, null);
            assert.equal((await linkedSubscription(canceled.id)).default_payment_card_last4, null);
          },
          webhook: span({ type: completed, kind: 'card_update_checkout', result: 'handled' }),
          checkout: checkoutSpan({ type: 'setup', result: 'handled' }),
        },
      );
    });

    it('saves the new card only on the subscription a card update from an older Ghost version names', async function () {
      const { customer, subscription } = await paidMember();
      const named = addSubscription(customer);
      assert.equal(await send('customer.subscription.updated', named), 200);
      const { paymentMethod, session } = cardUpdateCheckout(customer.id, {
        last4: '4444',
        subscriptionId: named.id,
      });

      await pinOutcome(
        { type: completed, object: session },
        {
          status: 200,
          writes: async () => {
            assert.equal(paymentMethod.customer, customer.id);
            assert.equal(heldSubscription(named.id).default_payment_method, paymentMethod.id);
            assert.equal((await linkedSubscription(named.id)).default_payment_card_last4, '4444');
            assert.equal(heldSubscription(subscription.id).default_payment_method, null);
            assert.equal(
              (await linkedSubscription(subscription.id)).default_payment_card_last4,
              null,
            );
          },
          webhook: span({ type: completed, kind: 'card_update_checkout', result: 'handled' }),
          checkout: checkoutSpan({ type: 'setup', result: 'handled' }),
        },
      );
    });

    it('records a donation under the donor’s name, shortened to fit, when it’s longer than Ghost stores', async function () {
      const email = `${stripeId('donor')}@example.com`;

      await pinOutcome(
        {
          type: completed,
          object: paymentCheckout({ metadata: { ghost_donation: 'true' }, email, name: LONG_NAME }),
        },
        {
          status: 200,
          writes: async () => {
            const donation = await db.knex('donation_payment_events').where({ email }).first();
            assert.equal(donation.name, FITTED_NAME);
          },
          webhook: span({ type: completed, kind: 'donation_checkout', result: 'handled' }),
          checkout: checkoutSpan({ type: 'donation', result: 'handled' }),
        },
      );
    });

    it.each([
      ['the message the donor left', 'Keep writing!', 'Keep writing!'],
      ['no message when the donor left it empty', null, null],
    ] as const)('records a donation with %s', async (_name, left, saved) => {
      const email = `${stripeId('donor')}@example.com`;

      await pinOutcome(
        {
          type: completed,
          object: paymentCheckout({
            metadata: { ghost_donation: 'true' },
            email,
            customFields: [donationMessage(left)],
          }),
        },
        {
          status: 200,
          writes: async () => {
            const donation = await db.knex('donation_payment_events').where({ email }).first();
            assert.equal(donation.donation_message, saved);
          },
          webhook: span({ type: completed, kind: 'donation_checkout', result: 'handled' }),
          checkout: checkoutSpan({ type: 'donation', result: 'handled' }),
        },
      );
    });

    it('records a member’s donation under the member’s name and email rather than those the donor gave Stripe', async function () {
      const { customer } = await paidMember({ name: 'A member' });
      const member = await memberByEmail(customer.email);

      await pinOutcome(
        {
          type: completed,
          object: paymentCheckout({
            metadata: { ghost_donation: 'true' },
            customer: customer.id,
            email: `${stripeId('payer')}@example.com`,
            name: 'Card Holder',
          }),
        },
        {
          status: 200,
          writes: async () => {
            const donation = await db
              .knex('donation_payment_events')
              .where({ member_id: member.id })
              .first();
            assert.deepEqual(
              { name: donation.name, email: donation.email },
              { name: 'A member', email: customer.email },
            );
          },
          webhook: span({ type: completed, kind: 'donation_checkout', result: 'handled' }),
          checkout: checkoutSpan({ type: 'donation', result: 'handled' }),
        },
      );
    });
  });

  describe('Donations, whenever their payment arrives', function () {
    const completed = 'checkout.session.completed';
    const paidLater = 'checkout.session.async_payment_succeeded';
    const handledDonation = (type: string) => ({
      webhook: span({ type, kind: 'donation_checkout', result: 'handled' }),
      checkout: checkoutSpan({ type: 'donation', result: 'handled' }),
    });
    const notPaidYet = {
      status: 200,
      writes: 'nothing',
      webhook: span({
        type: completed,
        kind: 'ignored',
        result: 'ignored',
        reason: 'donation_not_paid',
      }),
      checkout: null,
    } as const;

    /** A donor no other test has, so the staff emails about their donations are theirs alone. */
    function donor() {
      return { name: `Donor ${stripeId('name')}`, email: `${stripeId('donor')}@example.com` };
    }

    /** How many emails have told the site's staff about a donation from the donor named `name`. */
    function staffEmailsAbout(name: string) {
      const sent = [];
      for (let index = 0; mail.getSentEmail(index); index += 1) {
        sent.push(mail.getSentEmail(index));
      }
      return sent.filter(
        (message) =>
          /One-time payment received/.test(message?.subject ?? '') &&
          message?.subject?.includes(name),
      ).length;
    }

    it.each([completed, paidLater])(
      'records one donation, with its amount and session, and tells staff once, for a paid donation sent twice on %s',
      async (type) => {
        const before = await donationsRecorded();
        const id = stripeId('cs');
        const { name, email } = donor();

        await pinOutcome(
          {
            type,
            object: paymentCheckout({ id, name, email, metadata: { ghost_donation: 'true' } }),
          },
          {
            // Stripe sends an event again whenever Ghost doesn't acknowledge it in time.
            attempts: 2,
            status: 200,
            writes: async () => {
              assert.deepEqual(await donationsAddedSince(before), [
                { amount: 1200, currency: 'usd' },
              ]);
              const donation = await db
                .knex('donation_payment_events')
                .where({ stripe_checkout_session_id: id })
                .first();
              assert.ok(donation);
              assert.equal(staffEmailsAbout(name), 1);
            },
            ...handledDonation(type),
          },
        );
      },
    );

    it('records a donation whose payment arrived after its checkout completed, and tells staff, only once it’s paid', async function () {
      const before = await donationsRecorded();
      const { name, email } = donor();
      const donation = { id: stripeId('cs'), name, email, metadata: { ghost_donation: 'true' } };
      const unpaid = paymentCheckout({ ...donation, paymentStatus: 'unpaid' });

      await pinOutcome({ type: completed, object: unpaid }, notPaidYet);
      assert.equal(staffEmailsAbout(name), 0);

      await pinOutcome(
        { type: paidLater, object: paymentCheckout(donation) },
        {
          attempts: 2,
          status: 200,
          writes: async () => {
            assert.deepEqual(await donationsAddedSince(before), [
              { amount: 1200, currency: 'usd' },
            ]);
            assert.equal(staffEmailsAbout(name), 1);
          },
          ...handledDonation(paidLater),
        },
      );

      // Stripe doesn't promise the order of its events: the unpaid completion can come last.
      await pinOutcome({ type: completed, object: unpaid }, notPaidYet);
      assert.equal(staffEmailsAbout(name), 1);
    });

    it('records no donation, and tells staff nothing, when the payment its checkout waited for fails', async function () {
      const { name, email } = donor();
      const unpaid = paymentCheckout({
        id: stripeId('cs'),
        name,
        email,
        metadata: { ghost_donation: 'true' },
        paymentStatus: 'unpaid',
      });

      await pinOutcome({ type: completed, object: unpaid }, notPaidYet);
      await pinOutcome(
        { type: 'checkout.session.async_payment_failed', object: unpaid },
        {
          status: 200,
          writes: 'nothing',
          webhook: span({
            type: 'checkout.session.async_payment_failed',
            kind: 'ignored',
            result: 'ignored',
            reason: 'payment_failed',
          }),
          checkout: null,
        },
      );
      assert.equal(staffEmailsAbout(name), 0);
    });

    it('records both donations, and tells staff about each, when a donor gives the same amount twice', async function () {
      const before = await donationsRecorded();
      const { name, email } = donor();

      for (const given of [1, 2]) {
        await pinOutcome(
          {
            type: completed,
            object: paymentCheckout({ name, email, metadata: { ghost_donation: 'true' } }),
          },
          {
            status: 200,
            writes: async () => {
              assert.equal((await donationsAddedSince(before)).length, given);
              assert.equal(staffEmailsAbout(name), given);
            },
            ...handledDonation(completed),
          },
        );
      }
    });

    it('shows a member’s donation once, with its session, in the member’s activity', async function () {
      const { customer } = await paidMember();
      const member = await memberByEmail(customer.email);
      const id = stripeId('cs');

      await pinOutcome(
        {
          type: completed,
          object: paymentCheckout({
            id,
            customer: customer.id,
            metadata: { ghost_donation: 'true' },
          }),
        },
        {
          attempts: 2,
          status: 200,
          writes: async () => {
            const filter = `type:donation_event+data.member_id:'${member.id}'`;
            const { body } = await adminAgent
              .get(`/members/events?filter=${encodeURIComponent(filter)}`)
              .expectStatus(200);
            assert.deepEqual(
              body.events.map(
                ({ data }: { data: { amount: number; stripe_checkout_session_id: string } }) => ({
                  amount: data.amount,
                  session: data.stripe_checkout_session_id,
                }),
              ),
              [{ amount: 1200, session: id }],
            );
          },
          ...handledDonation(completed),
        },
      );
    });
  });

  describe('Gift purchases, whenever their payment arrives', function () {
    it.each(['checkout.session.completed', 'checkout.session.async_payment_succeeded'])(
      'records a paid gift purchase as purchased on %s',
      async (type) => {
        const { sessionId, giftId } = await startGiftCheckout();

        await pinOutcome(
          {
            type,
            object: paymentCheckout({
              id: sessionId,
              metadata: { ghost_gift_id: giftId },
              amount: 500,
            }),
          },
          {
            status: 200,
            writes: async () => {
              assert.equal(await giftStatus(giftId), 'purchased');
            },
            webhook: span({ type, kind: 'gift_checkout', result: 'handled' }),
            checkout: checkoutSpan({ type: 'gift', result: 'handled' }),
          },
        );
      },
    );

    it('records the email the buyer gave Stripe, trimmed, on a gift Ghost holds no buyer email for', async function () {
      const { sessionId, giftId } = await startGiftCheckout();
      await db.knex('gifts').where({ id: giftId }).update({ buyer_email: null });
      const bought = paymentCheckout({
        id: sessionId,
        metadata: { ghost_gift_id: giftId },
        amount: 500,
        email: '  stripe-buyer@example.com  ',
      });

      await pinOutcome(
        { type: 'checkout.session.completed', object: bought },
        {
          status: 200,
          writes: async () => {
            const gift = await models.Gift.findOne({ id: giftId }, { require: true });
            assert.equal(gift.get('status'), 'purchased');
            assert.equal(gift.get('buyer_email'), 'stripe-buyer@example.com');
          },
          webhook: span({
            type: 'checkout.session.completed',
            kind: 'gift_checkout',
            result: 'handled',
          }),
          checkout: checkoutSpan({ type: 'gift', result: 'handled' }),
        },
      );
    });

    // Before 2026-08-19, Ghost marked a gift's checkout with `ghost_gift` and created the gift
    // only once it was paid. A site that upgraded while such a gift's delayed payment settled
    // still receives its payment, which has no gift id for Ghost to complete, so it fails loudly.
    itWritesNothing([
      {
        name: 'responds with 500 on every attempt to a paid gift whose checkout started before Ghost recorded gifts ahead of their checkout',
        event: () => ({
          type: 'checkout.session.async_payment_succeeded',
          object: paymentCheckout({ metadata: { ghost_gift: 'true' }, amount: 500 }),
        }),
        attempts: 2,
        status: 500,
        webhook: span(
          {
            type: 'checkout.session.async_payment_succeeded',
            ...failedBecause('unreadable_stripe_event', 'ghost'),
          },
          'STRIPE_WEBHOOK_UNREADABLE_EVENT',
        ),
        checkout: null,
      },
    ]);
  });

  describe('checkout.session.async_payment_succeeded and async_payment_failed', function () {
    itWritesNothing([
      {
        name: 'responds with 200 to a paid signup’s delayed payment, as its checkout already started it',
        event: () => ({
          type: 'checkout.session.async_payment_succeeded',
          object: { ...paymentCheckout(), mode: 'subscription' },
        }),
        status: 200,
        webhook: span({
          type: 'checkout.session.async_payment_succeeded',
          kind: 'ignored',
          result: 'ignored',
          reason: 'not_a_payment_checkout',
        }),
        checkout: null,
      },
      {
        name: 'responds with 200 and leaves the gift pending when a delayed payment fails',
        event: async () => {
          const { sessionId, giftId } = await startGiftCheckout();
          return {
            type: 'checkout.session.async_payment_failed',
            object: paymentCheckout({
              id: sessionId,
              metadata: { ghost_gift_id: giftId },
              paymentStatus: 'unpaid',
            }),
          };
        },
        status: 200,
        webhook: span({
          type: 'checkout.session.async_payment_failed',
          kind: 'ignored',
          result: 'ignored',
          reason: 'payment_failed',
        }),
        checkout: null,
      },
    ]);
  });

  describe('Sites sharing a Stripe account', function () {
    // Stripe sends each event on an account to every webhook endpoint on it, so each site on a
    // shared account receives the other sites' checkouts too.
    const completed = 'checkout.session.completed';
    const anotherSite = { ghost_site_uuid: crypto.randomUUID() };

    /** An event about a checkout another site created, which this site ignores. */
    function anotherSitesCheckout(
      name: string,
      type: string,
      object: () => object,
    ): NothingWritten {
      return {
        name,
        event: () => ({ type, object: object() }),
        status: 200,
        webhook: span({ type, kind: 'ignored', result: 'ignored', reason: 'another_site' }),
        checkout: null,
      };
    }

    itWritesNothing([
      anotherSitesCheckout(
        'responds with 200 to a signup on another site, with newsletters this site doesn’t have',
        completed,
        () =>
          subscriptionCheckout(stripeCustomer(), {
            ...anotherSite,
            newsletters: JSON.stringify([{ id: 'a00000000000000000000001' }]),
          }),
      ),
      anotherSitesCheckout('responds with 200 to a donation to another site', completed, () =>
        paymentCheckout({ metadata: { ...anotherSite, ghost_donation: 'true' } }),
      ),
      anotherSitesCheckout('responds with 200 to a card update on another site', completed, () => ({
        ...cardUpdateCheckout(stripeId('cus')).session,
        metadata: anotherSite,
      })),
      anotherSitesCheckout(
        'responds with 200 when the delayed payment for a gift on another site arrives',
        'checkout.session.async_payment_succeeded',
        () =>
          paymentCheckout({
            metadata: { ...anotherSite, ghost_gift_id: 'a00000000000000000000003' },
          }),
      ),
    ]);

    it('creates a paid member from a signup checkout this site created', async function () {
      const bought = stripeCustomer();
      const { metadata } = await startCheckout({ customerEmail: bought.customer.email });

      await pinOutcome(
        { type: completed, object: subscriptionCheckout(bought, metadata) },
        {
          status: 200,
          writes: async () => {
            await DomainEvents.allSettled();
            await mockManager.assert.sentEmailEventually({
              to: bought.customer.email,
              subject: /Thank you for signing up/,
            });
            assert.equal((await memberByEmail(bought.customer.email)).get('status'), 'paid');
          },
          webhook: span({ type: completed, kind: 'subscription_checkout', result: 'handled' }),
          checkout: checkoutSpan({
            type: 'subscription',
            signup: 'pending_checkout',
            member: 'new',
            result: 'handled',
          }),
        },
      );
    });

    it('completes a checkout whose buyer sent another site’s uuid in its metadata', async function () {
      const bought = stripeCustomer();
      const { metadata } = await startCheckout({
        customerEmail: bought.customer.email,
        metadata: anotherSite,
      });

      await pinOutcome(
        { type: completed, object: subscriptionCheckout(bought, metadata) },
        {
          status: 200,
          writes: async () => {
            await DomainEvents.allSettled();
            await mockManager.assert.sentEmailEventually({
              to: bought.customer.email,
              subject: /Thank you for signing up/,
            });
            assert.equal((await memberByEmail(bought.customer.email)).get('status'), 'paid');
          },
          webhook: span({ type: completed, kind: 'subscription_checkout', result: 'handled' }),
          checkout: checkoutSpan({
            type: 'subscription',
            signup: 'pending_checkout',
            member: 'new',
            result: 'handled',
          }),
        },
      );
    });

    it('records a donation from a donation checkout this site created', async function () {
      const before = await donationsRecorded();
      const { sessionId, metadata } = await startCheckout({
        type: 'donation',
        customerEmail: 'donor@example.com',
      });

      await pinOutcome(
        { type: completed, object: paymentCheckout({ id: sessionId, metadata }) },
        {
          status: 200,
          writes: async () => {
            assert.deepEqual(await donationsAddedSince(before), [
              { amount: 1200, currency: 'usd' },
            ]);
          },
          webhook: span({ type: completed, kind: 'donation_checkout', result: 'handled' }),
          checkout: checkoutSpan({ type: 'donation', result: 'handled' }),
        },
      );
    });
  });

  describe('checkout.session.expired', function () {
    const expired = 'checkout.session.expired';
    const ExpiredCount = z.object({
      value: z.number(),
      labels: z.object({ type: z.string() }),
    });

    function expiredSession(
      mode: 'subscription' | 'payment' | 'setup',
      metadata: Record<string, string>,
      id = stripeId('cs'),
    ) {
      return {
        id,
        object: 'checkout.session',
        mode,
        status: 'expired',
        payment_status: mode === 'setup' ? 'no_payment_required' : 'unpaid',
        created: now() - 60 * 60 * 24,
        expires_at: now(),
        livemode: false,
        customer: null,
        customer_details: null,
        subscription: null,
        payment_intent: null,
        setup_intent: null,
        metadata,
      };
    }

    function expiredCheckoutsCounted() {
      return metrics.tracked('stripe_checkout.expire').map((count) => ExpiredCount.parse(count));
    }

    async function started(mode: 'subscription' | 'payment', body: Record<string, unknown> = {}) {
      const { sessionId, metadata } = await startCheckout({
        customerEmail: `${stripeId('buyer')}@example.com`,
        ...body,
      });
      return expiredSession(mode, metadata, sessionId);
    }

    async function thisSite() {
      const { metadata } = await started('subscription');
      return { ghost_site_uuid: metadata.ghost_site_uuid };
    }

    it.each([
      ['subscription', () => started('subscription')],
      ['donation', () => started('payment', { type: 'donation' })],
      ['gift', () => started('payment', { type: 'gift' })],
      ['setup', async () => expiredSession('setup', await thisSite())],
    ] as const)(
      'counts an expired %s checkout this site started, and writes nothing',
      async (type, session) => {
        await pinOutcome(
          { type: expired, object: await session() },
          {
            status: 200,
            writes: 'nothing',
            webhook: span({ type: expired, kind: 'expired_checkout', result: 'handled' }),
            checkout: null,
          },
        );

        assert.deepEqual(expiredCheckoutsCounted(), [{ value: 1, labels: { type } }]);
      },
    );

    it.each([
      [
        'a checkout another site started',
        'another_site',
        async () => expiredSession('subscription', { ghost_site_uuid: crypto.randomUUID() }),
      ],
      [
        'a checkout no Ghost site started, such as a Payment Link’s',
        'not_a_ghost_checkout',
        async () => expiredSession('subscription', {}),
      ],
      [
        'a preview of this site’s checkout settings',
        'checkout_preview',
        async () =>
          expiredSession('subscription', {
            ...(await thisSite()),
            ghost_checkout_preview: 'true',
          }),
      ],
      [
        'the session Ghost reads the Stripe account’s branding from',
        'checkout_preview',
        async () => expiredSession('setup', { ghost_checkout_preview: 'true' }),
      ],
    ] as const)(
      'responds with 200 to %s expiring, counts nothing and writes nothing',
      async (_name, reason, session) => {
        await pinOutcome(
          { type: expired, object: await session() },
          {
            status: 200,
            writes: 'nothing',
            webhook: span({ type: expired, kind: 'ignored', result: 'ignored', reason }),
            checkout: null,
          },
        );

        assert.deepEqual(expiredCheckoutsCounted(), []);
      },
    );
  });

  describe('customer.subscription.updated', function () {
    const updated = 'customer.subscription.updated';

    itWritesNothing([
      {
        name: 'responds with 200 when no member has the subscription’s Stripe customer',
        event: () => ({ type: updated, object: subscriptionFor(stripeId('cus')) }),
        status: 200,
        webhook: span({ type: updated, kind: 'subscription', result: 'handled' }),
        checkout: null,
      },
      {
        name: 'responds with 400 on every attempt when the subscription’s Stripe coupon isn’t a valid offer',
        event: async () => {
          const { customer } = await paidMember();
          const coupon = {
            id: stripeId('coupon'),
            object: 'coupon',
            amount_off: null,
            currency: 'usd',
            duration: 'forever',
            duration_in_months: null,
            name: '12.5% off',
            percent_off: 12.5,
            valid: true,
          };
          stripeMocker.coupons.push(coupon);
          const discount = {
            id: stripeId('di'),
            object: 'discount',
            coupon,
            customer: customer.id,
            start: now(),
            end: null,
          };
          return { type: updated, object: addSubscription(customer, { discount }) };
        },
        attempts: 2,
        status: 400,
        webhook: span(
          { type: updated, kind: 'subscription', ...failedBecause('unclassified', 'ghost') },
          'ValidationError',
        ),
        checkout: null,
      },
      {
        name: 'responds with 200 to a subscription with more than one price when no member has its Stripe customer, as it isn’t the site’s',
        event: () => ({
          type: updated,
          object: subscriptionFor(stripeId('cus'), {
            prices: [priceFor(FIXTURE_PRODUCT, 'price_a'), priceFor(FIXTURE_PRODUCT, 'price_b')],
          }),
        }),
        status: 200,
        webhook: span({ type: updated, kind: 'subscription', result: 'handled' }),
        checkout: null,
      },
      {
        name: 'responds with 200 to a member’s subscription with more than one price, such as one created in the Stripe dashboard, as the event says how many prices it has, which a retry sends unchanged',
        event: async () => {
          const { customer } = await paidMember();
          const prices = [
            priceFor(FIXTURE_PRODUCT, 'price_a'),
            priceFor(FIXTURE_PRODUCT, 'price_b'),
          ];
          return { type: updated, object: addSubscription(customer, { prices }) };
        },
        status: 200,
        webhook: span({
          type: updated,
          kind: 'subscription',
          ...refusedBecause('unsupported_subscription', false),
        }),
        checkout: null,
      },
    ]);

    it('saves the card a member’s Stripe customer pays with on a subscription without a card of its own, as when they change their card in the billing portal', async function () {
      const { customer } = await paidMember();
      const paymentMethod = {
        id: stripeId('pm'),
        object: 'payment_method',
        type: 'card',
        customer: customer.id,
        billing_details: { name: 'Card Holder', email: null, phone: null, address: null },
        card: { brand: 'visa', last4: '1881', exp_month: 12, exp_year: 2034, country: 'GB' },
      };
      stripeMocker.paymentMethods.push(paymentMethod);
      Object.assign(customer, { invoice_settings: { default_payment_method: paymentMethod.id } });
      const subscription = addSubscription(customer);

      assert.equal(await send(updated, subscription), 200);

      assert.equal((await linkedSubscription(subscription.id)).default_payment_card_last4, '1881');
    });

    it('saves no card on a subscription when neither it nor the member’s Stripe customer has one', async function () {
      const { customer } = await paidMember();
      Object.assign(customer, { invoice_settings: { default_payment_method: null } });
      const subscription = addSubscription(customer);

      assert.equal(await send(updated, subscription), 200);

      assert.equal((await linkedSubscription(subscription.id)).default_payment_card_last4, null);
    });

    /**
     * A discount of half off for three months, from a coupon Stripe holds, as Stripe sends it on a
     * subscription of `customer`: it started a minute ago and ends in 90 days.
     */
    function repeatingDiscount(customer: { id: string }) {
      const coupon = {
        // Short enough to fit in the name of the offer Ghost creates for the coupon.
        id: `co_${crypto.randomBytes(5).toString('hex')}`,
        object: 'coupon',
        amount_off: null,
        currency: null,
        duration: 'repeating',
        duration_in_months: 3,
        name: '50% off',
        percent_off: 50,
        valid: true,
      };
      stripeMocker.coupons.push(coupon);
      const start = now() - 60;
      return {
        id: stripeId('di'),
        object: 'discount',
        coupon,
        customer: customer.id,
        start,
        end: start + 60 * 60 * 24 * 90,
      };
    }

    it('saves when the discount on a subscription started and when it ends', async function () {
      const { customer } = await paidMember();
      const discount = repeatingDiscount(customer);
      const subscription = addSubscription(customer, { discount });

      assert.equal(await send(updated, subscription), 200);

      const linked = await linkedSubscription(subscription.id);
      assert.equal(new Date(linked.discount_start).getTime(), discount.start * 1000);
      assert.equal(new Date(linked.discount_end).getTime(), discount.end * 1000);
    });

    it('clears when the discount on a subscription started and ends once Stripe removes the discount', async function () {
      const { customer } = await paidMember();
      const subscription = addSubscription(customer, { discount: repeatingDiscount(customer) });
      assert.equal(await send(updated, subscription), 200);
      assert.notEqual((await linkedSubscription(subscription.id)).discount_start, null);

      Object.assign(subscription, { discount: null });
      assert.equal(await send(updated, subscription), 200);

      const linked = await linkedSubscription(subscription.id);
      assert.equal(linked.discount_start, null);
      assert.equal(linked.discount_end, null);
    });

    it('saves when a subscription’s trial started and when it ends', async function () {
      const { customer } = await paidMember();
      const trialStart = now() - 60;
      const trialEnd = trialStart + 60 * 60 * 24 * 7;
      const subscription = addSubscription(customer);
      Object.assign(subscription, {
        status: 'trialing',
        trial_start: trialStart,
        trial_end: trialEnd,
      });

      assert.equal(await send(updated, subscription), 200);

      const linked = await linkedSubscription(subscription.id);
      assert.equal(new Date(linked.trial_start_at).getTime(), trialStart * 1000);
      assert.equal(new Date(linked.trial_end_at).getTime(), trialEnd * 1000);
    });
  });

  describe('customer.subscription.created', function () {
    it('records where the member came from, with the UTM parameters of the link they followed, from the metadata of a subscription Stripe sends without a checkout', async function () {
      const { customer } = await paidMember();
      const post = await db.knex('posts').first();
      // Every key Ghost writes into a subscription's metadata for where the member came from.
      const metadata = {
        attribution_id: post.id,
        attribution_url: '/a-post/',
        attribution_type: 'post',
        referrer_source: 'Google',
        referrer_medium: 'search',
        referrer_url: 'https://www.google.com/',
        utm_source: 'newsletter',
        utm_medium: 'email',
        utm_campaign: 'summer',
        utm_term: 'stripe',
        utm_content: 'header',
      };
      const subscription = addSubscription(customer);
      Object.assign(subscription, { metadata });

      assert.equal(await send('customer.subscription.created', subscription), 200);

      const { id } = await linkedSubscription(subscription.id);
      const started = await db
        .knex('members_subscription_created_events')
        .where({ subscription_id: id })
        .first(Object.keys(metadata));
      assert.deepEqual({ ...started }, metadata);
    });
  });

  describe('invoice.payment_succeeded', function () {
    const paid = 'invoice.payment_succeeded';

    it.each([
      ['Ghost’s', undefined, {}],
      ['a different', '2099-01-01', { unexpected_api_version: '2099-01-01' }],
    ])(
      'records the amount paid for a member’s invoice sent at %s Stripe API version, and logs an error for a version Ghost doesn’t expect',
      async (_version, apiVersion, versionLabels) => {
        const { customer, subscription } = await paidMember();
        const before = await paymentsOf(customer.id);
        const errored: { args: unknown[][] } = sinon.spy(logging, 'error');

        await pinOutcome(
          { type: paid, object: invoiceFor(subscription), apiVersion },
          {
            status: 200,
            writes: async () => {
              assert.deepEqual(await paymentsAddedSince(customer.id, before), [
                { amount: 375, currency: 'usd' },
              ]);
            },
            webhook: span({ type: paid, kind: 'invoice', result: 'handled', ...versionLabels }),
            checkout: null,
          },
        );

        const mismatches = errored.args
          .map(([fields]) => VersionMismatchLine.safeParse(fields))
          .flatMap((line) => (line.success ? [line.data] : []));
        assert.deepEqual(
          mismatches,
          apiVersion
            ? [{ api_version: apiVersion, expected_api_version: StripeAPI.API_VERSION }]
            : [],
        );
      },
    );

    it('responds with 200 and records no payment for a $0 invoice, such as the start of a trial', async function () {
      const { customer, subscription } = await paidMember();
      const before = await paymentsOf(customer.id);

      await pinOutcome(
        { type: paid, object: invoiceFor(subscription, { amountPaid: 0 }) },
        {
          status: 200,
          writes: async () => {
            assert.deepEqual(await paymentsAddedSince(customer.id, before), []);
          },
          webhook: span({ type: paid, kind: 'invoice', result: 'handled' }),
          checkout: null,
        },
      );
    });

    itWritesNothing([
      {
        name: 'responds with 200 to an invoice without a subscription, such as a donation’s invoice',
        event: () => ({
          type: paid,
          object: { ...invoiceFor({ id: '', customer: stripeId('cus') }), subscription: null },
        }),
        status: 200,
        webhook: span({ type: paid, kind: 'invoice', result: 'handled' }),
        checkout: null,
      },
      {
        name: 'responds with 200 to an invoice for a product that is not one of the site’s tiers',
        event: () => ({
          type: paid,
          object: invoiceFor(
            subscriptionFor(stripeId('cus'), { prices: [priceFor('prod_of_another_site')] }),
          ),
        }),
        status: 200,
        webhook: span({ type: paid, kind: 'invoice', result: 'handled' }),
        checkout: null,
      },
      {
        name: 'responds with 200 to an invoice whose subscription has more than one price',
        event: () => ({
          type: paid,
          object: invoiceFor(
            subscriptionFor(stripeId('cus'), {
              prices: [priceFor(FIXTURE_PRODUCT, 'price_a'), priceFor(FIXTURE_PRODUCT, 'price_b')],
            }),
          ),
        }),
        status: 200,
        webhook: span({ type: paid, kind: 'invoice', result: 'handled' }),
        checkout: null,
      },
      {
        name: 'responds with 404 on every attempt to a subscription’s first invoice for one of the site’s tiers when no member has the Stripe customer, as the checkout that makes the buyer a member can arrive after it',
        event: () => ({
          type: paid,
          object: invoiceFor(subscriptionFor(stripeId('cus')), {
            billingReason: 'subscription_create',
          }),
        }),
        attempts: 2,
        status: 404,
        webhook: span({
          type: paid,
          kind: 'invoice',
          ...refusedBecause('no_member_for_customer', true),
        }),
        checkout: null,
      },
      {
        name: 'responds with 200 to a renewal’s invoice for one of the site’s tiers when no member has the Stripe customer, as no checkout is coming to make them one',
        event: () => ({ type: paid, object: invoiceFor(subscriptionFor(stripeId('cus'))) }),
        status: 200,
        webhook: span({
          type: paid,
          kind: 'invoice',
          ...refusedBecause('no_member_for_customer', false),
        }),
        checkout: null,
      },
      ...(
        [
          [
            'the publisher has revoked Ghost’s access to their Stripe account',
            STRIPE.accessRevoked,
          ],
          [
            'Ghost’s key has lost its access to the publisher’s Stripe account',
            STRIPE.permissionRevoked,
          ],
        ] as const
      ).map(([which, reply]): NothingWritten => ({
        name: `responds with 401 when ${which}`,
        event: async () => {
          const { subscription } = await paidMember();
          stripeFails(reply);
          return { type: paid, object: invoiceFor(subscription) };
        },
        status: 401,
        webhook: span({
          type: paid,
          kind: 'invoice',
          ...refusedBecause('stripe_access_revoked', true),
        }),
        checkout: null,
      })),
      {
        name: 'responds with 500 on every attempt when Stripe returns the invoice’s subscription without fields Ghost reads',
        event: async () => {
          const { subscription } = await paidMember();
          const onStripe = stripeMocker.subscriptions.find(
            (held: { id: string }) => held.id === subscription.id,
          );
          delete onStripe.items;
          return { type: paid, object: invoiceFor(subscription) };
        },
        attempts: 2,
        status: 500,
        webhook: span(
          { type: paid, kind: 'invoice', ...failedBecause('unreadable_stripe_response', 'ghost') },
          'STRIPE_RESPONSE_UNREADABLE',
        ),
        checkout: null,
      },
      {
        name: 'responds with 500 on every attempt to an invoice without fields Ghost reads',
        event: async () => {
          const { subscription } = await paidMember();
          const { currency: _currency, ...withoutCurrency } = invoiceFor(subscription);
          return { type: paid, object: withoutCurrency };
        },
        attempts: 2,
        status: 500,
        webhook: span(
          { type: paid, ...failedBecause('unreadable_stripe_event', 'ghost') },
          'STRIPE_WEBHOOK_UNREADABLE_EVENT',
        ),
        checkout: null,
      },
      {
        name: 'responds with 500 to an invoice at a Stripe API version that moved its subscription, and records that version',
        event: () => {
          const { subscription: _moved, ...invoice } = invoiceFor({
            id: stripeId('sub'),
            customer: stripeId('cus'),
          });
          return { type: paid, object: invoice, apiVersion: '2025-03-31.basil' };
        },
        status: 500,
        webhook: span(
          {
            type: paid,
            unexpected_api_version: '2025-03-31.basil',
            ...failedBecause('unreadable_stripe_event', 'ghost'),
          },
          'STRIPE_WEBHOOK_UNREADABLE_EVENT',
        ),
        checkout: null,
      },
    ]);
  });

  describe('charge.refunded', function () {
    it('records a gift as refunded when its payment is refunded', async function () {
      const { sessionId, giftId } = await startGiftCheckout();
      const bought = paymentCheckout({
        id: sessionId,
        metadata: { ghost_gift_id: giftId },
        amount: 500,
      });
      assert.equal(await send('checkout.session.completed', bought), 200);

      await pinOutcome(
        {
          type: 'charge.refunded',
          object: {
            id: stripeId('ch'),
            object: 'charge',
            payment_intent: bought.payment_intent,
            invoice: null,
            refunded: true,
          },
        },
        {
          status: 200,
          writes: async () => {
            assert.equal(await giftStatus(giftId), 'refunded');
          },
          webhook: span({ type: 'charge.refunded', kind: 'refund', result: 'handled' }),
          checkout: null,
        },
      );
    });

    itWritesNothing([
      {
        name: 'responds with 200 to a refund that is not for a gift',
        event: () => ({
          type: 'charge.refunded',
          object: {
            id: stripeId('ch'),
            object: 'charge',
            payment_intent: stripeId('pi'),
            invoice: null,
            refunded: true,
          },
        }),
        status: 200,
        webhook: span({ type: 'charge.refunded', kind: 'refund', result: 'handled' }),
        checkout: null,
      },
      {
        name: 'responds with 200 and leaves the gift purchased when its payment is refunded in part',
        event: async () => {
          const { sessionId, giftId } = await startGiftCheckout();
          const bought = paymentCheckout({
            id: sessionId,
            metadata: { ghost_gift_id: giftId },
            amount: 500,
          });
          assert.equal(await send('checkout.session.completed', bought), 200);
          return {
            type: 'charge.refunded',
            object: {
              id: stripeId('ch'),
              object: 'charge',
              payment_intent: bought.payment_intent,
              invoice: null,
              amount: 500,
              amount_refunded: 100,
              refunded: false,
            },
          };
        },
        status: 200,
        webhook: span({
          type: 'charge.refunded',
          kind: 'ignored',
          result: 'ignored',
          reason: 'partial_refund',
        }),
        checkout: null,
      },
      {
        name: 'responds with 200 to a refund of a charge made without a payment intent',
        event: () => ({
          type: 'charge.refunded',
          object: {
            id: stripeId('ch'),
            object: 'charge',
            payment_intent: null,
            invoice: null,
            refunded: true,
          },
        }),
        status: 200,
        webhook: span({ type: 'charge.refunded', kind: 'refund', result: 'handled' }),
        checkout: null,
      },
    ]);
  });

  describe('The event each delivery records', function () {
    const paid = 'invoice.payment_succeeded';

    it('records the same event id, and the age of the event, on every attempt to deliver it', async function () {
      const id = stripeId('evt');
      const twoDays = 2 * 24 * 60 * 60;
      const anHour = 60 * 60;
      const { currency: _currency, ...unreadable } = invoiceFor({
        id: stripeId('sub'),
        customer: stripeId('cus'),
      });
      const clock = mockSystemTime();
      try {
        const payload = eventOf(paid, unreadable, { id, created: now() - twoDays });

        assert.equal(await deliver(payload), 500);
        clock.tick(anHour * 1000);
        assert.equal(await deliver(payload), 500);

        assert.deepEqual(
          metrics
            .tracked('stripe.webhook')
            .map(({ labels, numeric_labels: numeric }) => [
              labels?.event_id,
              numeric?.event_age_seconds,
            ]),
          [
            [id, twoDays],
            [id, twoDays + anHour],
          ],
        );
      } finally {
        clock.restore();
      }
    });

    it('responds with 500 and records the failure as Ghost’s when the event has no id', async function () {
      const payload = JSON.stringify({
        object: 'event',
        type: paid,
        api_version: StripeAPI.API_VERSION,
        created: now(),
        data: { object: invoiceFor({ id: stripeId('sub'), customer: stripeId('cus') }) },
      });

      assert.equal(await deliver(payload), 500);

      assert.deepEqual(spansOf(metrics, 'stripe.webhook'), [
        span(failedBecause('unreadable_stripe_event', 'ghost'), 'STRIPE_WEBHOOK_UNREADABLE_EVENT'),
      ]);
    });
  });
});
