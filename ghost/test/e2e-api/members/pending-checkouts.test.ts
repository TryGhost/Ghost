import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import sinon from 'sinon';
import Stripe from 'stripe';

// Under Vitest, `import` of a CommonJS module gets a separate copy of it, and these must be the
// instances Ghost booted with, so the mock manager's stubs reach Ghost.
const {
  agentProvider,
  fixtureManager,
  mockManager,
}: typeof import('../../utils/e2e-framework') = require('../../utils/e2e-framework');
const db: typeof import('../../../core/server/data/db') = require('../../../core/server/data/db');
const logging = require('@tryghost/logging');
const models = require('../../../core/server/models');
const membersService = require('../../../core/server/services/members');
const DomainEvents = require('@tryghost/domain-events');
const { API_VERSION } = require('../../../core/server/services/stripe/stripe-api');

type Agents = Awaited<ReturnType<typeof agentProvider.getAgentsForMembers>>;

interface HeldSession {
  customer_email: string;
  success_url: string;
  metadata: Record<string, string>;
  subscription_data: { items: { plan: string }[]; metadata?: Record<string, string> };
}

// Used only to sign events, so it never makes a request.
const signer = new Stripe('sk_test_signing_only', { apiVersion: '2020-08-27' }).webhooks;

describe('Pending checkouts', function () {
  const { stripeMocker } = mockManager;
  let adminAgent: Agents['adminAgent'];
  let membersAgent: Agents['membersAgent'];
  let metrics: ReturnType<typeof mockManager.mockMetrics>;
  let mail: ReturnType<typeof mockManager.mockMail>;
  let paidTierId: string;
  // The newsletters each test creates, archived after it, so later members don't get them.
  let created: { id: string; name: string }[] = [];

  beforeAll(async function () {
    const agents = await agentProvider.getAgentsForMembers();
    adminAgent = agents.adminAgent;
    membersAgent = agents.membersAgent;
    await fixtureManager.init('posts', 'members');
    await adminAgent.loginAsOwner();
    const { body } = await adminAgent.get('/tiers/').expectStatus(200);
    paidTierId = body.tiers.find((tier: { type: string }) => tier.type === 'paid').id;
  });

  beforeEach(function () {
    mockManager.mockStripe();
    mail = mockManager.mockMail();
    metrics = mockManager.mockMetrics();
  });

  afterEach(async function () {
    try {
      for (const { id } of created) {
        await adminAgent
          .put(`/newsletters/${id}/`)
          .body({ newsletters: [{ status: 'archived' }] })
          .expectStatus(200);
      }
    } finally {
      created = [];
      mockManager.restore();
      sinon.restore();
    }
  });

  async function createNewsletters(names: string[]) {
    const newsletters = [];
    for (const name of names) {
      const { body } = await adminAgent
        .post('/newsletters/')
        .body({ newsletters: [{ name }] })
        .expectStatus(201);
      newsletters.push(body.newsletters[0]);
      created.push(body.newsletters[0]);
    }
    return newsletters;
  }

  function choosing(newsletters: { name: string }[]) {
    return JSON.stringify(newsletters.map(({ name }) => ({ name })));
  }

  async function startCheckout(
    email: string,
    metadata: object,
    request: object = {},
  ): Promise<HeldSession> {
    await membersAgent
      .post('/api/create-stripe-checkout-session/')
      .body({ tierId: paidTierId, cadence: 'month', customerEmail: email, metadata, ...request })
      .expectStatus(200);
    return stripeMocker.checkoutSessions.at(-1);
  }

  async function payFor(session: HeldSession) {
    const customer = stripeMocker.createCustomer({ email: session.customer_email });
    const price = stripeMocker.prices.find(
      ({ id }: { id: string }) => id === session.subscription_data.items[0].plan,
    );
    const subscription = await stripeMocker.createSubscription(
      { customer, price },
      { sendWebhook: false },
    );
    const payload = JSON.stringify({
      id: `evt_${crypto.randomBytes(12).toString('hex')}`,
      created: Math.floor(Date.now() / 1000),
      type: 'checkout.session.completed',
      api_version: API_VERSION,
      data: {
        object: {
          id: `cs_${crypto.randomBytes(12).toString('hex')}`,
          object: 'checkout.session',
          mode: 'subscription',
          payment_status: 'paid',
          created: Math.floor(Date.now() / 1000),
          customer: customer.id,
          subscription: subscription.id,
          metadata: session.metadata,
        },
      },
    });
    await membersAgent
      .post('/webhooks/stripe/')
      .body(payload)
      .header('content-type', 'application/json')
      .header(
        'stripe-signature',
        signer.generateTestHeaderString({ payload, secret: process.env.WEBHOOK_SECRET ?? '' }),
      )
      .expectStatus(200);
  }

  async function memberWith(email: string) {
    const {
      body: {
        members: [found],
      },
    } = await adminAgent.get(`/members/?search=${encodeURIComponent(email)}`).expectStatus(200);
    const { body } = await adminAgent.get(`/members/${found.id}/`).expectStatus(200);
    return body.members[0];
  }

  async function defaultNewsletterIds() {
    const { body } = await adminAgent
      .get(
        `/newsletters/?limit=all&filter=${encodeURIComponent(
          'status:active+subscribe_on_signup:true+visibility:members',
        )}`,
      )
      .expectStatus(200);
    return body.newsletters.map(({ id }: { id: string }) => id).sort();
  }

  const idsOf = (newsletters: { id: string }[]) => newsletters.map(({ id }) => id).sort();

  function signupEmailsTo(email: string) {
    const sent = [];
    for (let index = 0; mail.getSentEmail(index); index += 1) {
      sent.push(mail.getSentEmail(index));
    }
    return sent.filter(
      (message) => message?.to === email && /Thank you for signing up/.test(message.subject ?? ''),
    ).length;
  }

  const signupsRead = () =>
    metrics
      .tracked('stripe_checkout.complete')
      .map(({ labels }: { labels: { signup?: string } }) => labels.signup);

  it('makes a paid member with every newsletter the buyer chose, while Stripe holds only a reference to them', async function () {
    // Ghost used to write the choice into one metadata value, 34 characters a newsletter, and
    // Stripe refuses a value over 500 characters, so 15 or more newsletters failed the checkout.
    const chosen = await createNewsletters(
      Array.from({ length: 30 }, (_, index) => `Pending choice ${index + 1}`),
    );
    const email = 'chose-thirty-newsletters@example.com';

    const session = await startCheckout(email, {
      name: 'Thirty Newsletters',
      newsletters: choosing(chosen),
      requestSrc: 'portal',
      fp_tid: 'affiliate-tid',
      // Keys Ghost reads back, which a client can't set.
      ghost_checkout_id: 'set-by-the-client',
      ghostSignupContext: 'already_authenticated',
      attribution_url: 'https://elsewhere.example/',
      urlHistory: [
        {
          path: '/pricing/',
          time: Date.now(),
          referrerSource: 'google',
          referrerMedium: null,
          referrerUrl: null,
          utmCampaign: 'spring_sale',
        },
      ],
    });

    assert.deepEqual(Object.keys(session.metadata).sort(), [
      'fp_tid',
      'ghost_checkout_id',
      'ghost_site_uuid',
      'ghost_traceparent',
      'requestSrc',
    ]);
    assert.notEqual(session.metadata.ghost_checkout_id, 'set-by-the-client');
    // A new buyer returns to the site signed in, with a magic link that makes them a member.
    assert.match(session.success_url, /[?&]token=/);
    // The subscription keeps where its buyer came from, which Stripe holds as long as it lasts.
    assert.equal(session.subscription_data.metadata?.utm_campaign, 'spring_sale');
    assert.equal(session.subscription_data.metadata?.referrer_source, 'Google');

    await payFor(session);

    const member = await memberWith(email);
    assert.equal(member.status, 'paid');
    assert.equal(member.name, 'Thirty Newsletters');
    assert.deepEqual(idsOf(member.newsletters), idsOf(chosen));
    assert.equal(member.attribution.type, 'url');
    assert.match(member.attribution.url, /\/pricing\/$/);
    assert.equal(member.attribution.referrer_source, 'Google');
    await mockManager.assert.sentEmailEventually({
      to: email,
      subject: /Thank you for signing up/,
    });
    assert.deepEqual(signupsRead(), ['pending_checkout']);
  });

  it('completes a checkout in the trace it was started in, under the span of its session, and one whose session names no trace under the webhook’s span', async function () {
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    await membersAgent
      .post('/api/create-stripe-checkout-session/')
      .header('traceparent', `00-${traceId}-00f067aa0ba902b7-01`)
      .body({
        tierId: paidTierId,
        cadence: 'month',
        customerEmail: 'traced-checkout@example.com',
        metadata: {},
      })
      .expectStatus(200);
    const named: HeldSession = stripeMocker.checkoutSessions.at(-1);
    const unnamed = await startCheckout('untraced-checkout@example.com', {});
    const { ghost_traceparent: _, ...metadata } = (
      await startCheckout('payment-link@example.com', {})
    ).metadata;

    await payFor(named);
    await payFor(unnamed);
    await payFor({ ...unnamed, customer_email: 'payment-link@example.com', metadata });

    const starts = metrics.tracked('stripe_checkout.start');
    const sessions = metrics.tracked('stripe_checkout.session');
    const webhooks = metrics.tracked('stripe.webhook');
    expect(starts[0]).toMatchObject({ trace: { id: traceId } });
    expect(metrics.tracked('stripe_checkout.complete')).toMatchObject([
      { trace: { id: traceId }, parent: sessions[0].span },
      { trace: starts[1].trace, parent: sessions[1].span },
      { trace: webhooks[2].trace, parent: webhooks[2].span },
    ]);
    expect(webhooks).not.toContainEqual(
      expect.objectContaining({ trace: expect.objectContaining({ id: traceId }) }),
    );
  });

  it('makes a paid member however long the buyer’s name, page and UTM tags are', async function () {
    // Stripe refuses a metadata value over 500 characters, and Ghost used to write each of these
    // into the session's metadata as it came.
    const name = 'N'.repeat(600);
    const path = `/${'p'.repeat(600)}/`;
    const email = 'long-details@example.com';

    const session = await startCheckout(email, {
      name,
      urlHistory: [
        {
          path,
          time: Date.now(),
          referrerSource: null,
          referrerMedium: null,
          referrerUrl: null,
          utmCampaign: 'c'.repeat(600),
        },
      ],
    });

    assert.equal(session.subscription_data.metadata?.attribution_url?.length, 500);
    assert.equal(session.subscription_data.metadata?.utm_campaign?.length, 191);

    await payFor(session);

    const member = await memberWith(email);
    assert.equal(member.status, 'paid');
    assert.equal(member.name, name.slice(0, 191));
    assert.ok(member.attribution.url.endsWith(path), member.attribution.url);
  });

  it('sends no signup email to a member who upgrades while signed in', async function () {
    const email = 'signed-in-upgrade@example.com';
    await adminAgent
      .post('/members/')
      .body({ members: [{ email }] })
      .expectStatus(201);
    // A member who signed up before the checkout started, which Ghost compares to the second.
    await db
      .knex('members')
      .where({ email })
      .update({ created_at: new Date(Date.now() - 60 * 1000) });
    const member = await models.Member.findOne({ email }, { require: true });
    const identity = await membersService.api.getMemberIdentityToken(member.get('transient_id'));

    const session = await startCheckout(email, { checkoutType: 'upgrade' }, { identity });
    // Stripe Checkout asks a buyer without a Stripe customer for their email address.
    await payFor({ ...session, customer_email: email });

    assert.equal((await memberWith(email)).status, 'paid');
    assert.deepEqual(
      metrics.tracked('stripe_checkout.complete').map(({ labels }: { labels: object }) => labels),
      [
        {
          type: 'subscription',
          signup: 'pending_checkout',
          result: 'handled',
          member: 'signed_in',
          shipping: 'none',
          phone: 'none',
        },
      ],
    );
    // The webhook starts the signup email without waiting for it. Another buyer's, started once
    // this webhook has responded, arrives after this one would have.
    const another = 'after-the-upgrade@example.com';
    await payFor(await startCheckout(another, {}));
    await mockManager.assert.sentEmailEventually({
      to: another,
      subject: /Thank you for signing up/,
    });
    assert.equal(signupEmailsTo(email), 0);
  });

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

  it('sends the signup email to a buyer Ghost couldn’t send a sign-in link before the checkout, and lets the paid welcome email greet the others', async function () {
    const turnOff = await paidWelcomeEmailOn();
    try {
      // A buyer who gives their email address gets a sign-in link before the checkout.
      const linked = 'linked-before-paying@example.com';
      await payFor(await startCheckout(linked, {}));
      // A buyer who doesn't has no way to sign in until the signup email arrives.
      const unlinked = 'no-email-given@example.com';
      const session = await startCheckout(unlinked, {}, { customerEmail: undefined });
      // Stripe Checkout asks a buyer without a Stripe customer for their email address.
      await payFor({ ...session, customer_email: unlinked });

      await mockManager.assert.sentEmailEventually({
        to: unlinked,
        subject: /Thank you for signing up/,
      });
      // The webhook starts the signup email without waiting for it, and the second buyer's
      // arrives after the first buyer's would have.
      assert.equal(signupEmailsTo(linked), 0);
    } finally {
      await turnOff();
    }
  });

  it('gives a buyer who chose no newsletters none', async function () {
    await createNewsletters(['Offered, not chosen']);
    const email = 'chose-none@example.com';

    await payFor(await startCheckout(email, { newsletters: choosing([]) }));

    const member = await memberWith(email);
    assert.equal(member.status, 'paid');
    assert.deepEqual(member.newsletters, []);
  });

  describe('the offer', function () {
    it('saves the offer the buyer took on their subscription', async function () {
      const {
        body: {
          offers: [offer],
        },
      } = await adminAgent
        .post('/offers/')
        .body({
          offers: [
            {
              name: 'A week to try',
              code: 'pending-checkout-trial',
              cadence: 'month',
              amount: 7,
              duration: 'trial',
              type: 'trial',
              currency: 'USD',
              tier: { id: paidTierId },
            },
          ],
        })
        .expectStatus(200);
      const email = 'took-an-offer@example.com';

      // A checkout for an offer names the offer rather than its tier and cadence.
      await payFor(
        await startCheckout(
          email,
          {},
          { offerId: offer.id, tierId: undefined, cadence: undefined },
        ),
      );

      const member = await memberWith(email);
      assert.equal(member.status, 'paid');
      assert.equal(member.subscriptions[0].offer?.id, offer.id);
    });

    it('ignores an offer the request’s metadata names', async function () {
      // Ghost used to pass a client's `offer` on to Stripe and save it when the checkout
      // completed, which failed the webhook for one that isn't an offer's id.
      const email = 'named-an-offer@example.com';

      const session = await startCheckout(email, { offer: 'not-an-offer-the-site-has' });

      assert.equal(session.metadata.offer, undefined);
      await payFor(session);
      const member = await memberWith(email);
      assert.equal(member.status, 'paid');
      assert.equal(member.subscriptions[0].offer, null);
    });
  });

  it('answers a checkout whose newsletters it can’t read as a bad request', async function () {
    await membersAgent
      .post('/api/create-stripe-checkout-session/')
      .body({
        tierId: paidTierId,
        cadence: 'month',
        customerEmail: 'unreadable-newsletters@example.com',
        metadata: { newsletters: 'not JSON' },
      })
      .expectStatus(400);
  });

  it('reads a session opened before Ghost kept pending checkouts from its metadata', async function () {
    const [chosen] = await createNewsletters(['Chosen before the upgrade']);
    const email = 'opened-before-upgrade@example.com';
    const session = await startCheckout(email, {});

    // The metadata an older Ghost wrote: the signup itself, and no pending checkout.
    await payFor({
      ...session,
      metadata: {
        ghost_site_uuid: session.metadata.ghost_site_uuid,
        ghostSignupContext: 'needs_magic_link_email',
        name: 'Opened Before',
        newsletters: JSON.stringify([{ id: chosen.id }]),
      },
    });

    const member = await memberWith(email);
    assert.equal(member.status, 'paid');
    assert.equal(member.name, 'Opened Before');
    assert.deepEqual(idsOf(member.newsletters), [chosen.id]);
    assert.deepEqual(signupsRead(), ['metadata']);
  });

  describe('a pending checkout Ghost can’t read back', function () {
    const cases = [
      {
        record: 'missing',
        // Deleted, as by the clean-up, or never written, as for a session another site opened.
        lose: (id: string) => db.knex('pending_checkouts').where({ id }).del(),
        events: ['stripe_checkout.pending_checkout.missing'],
      },
      {
        record: 'unreadable',
        // As a later version of Ghost may have written it before a downgrade. Records are never
        // updated, so it's written again.
        lose: async (id: string) => {
          await db.knex('pending_checkouts').where({ id }).del();
          await db.knex('pending_checkouts').insert({
            id,
            payload: '{"from":"a later version"}',
            created_at: new Date(),
            expires_at: new Date(Date.now() + 60 * 60 * 1000),
          });
        },
        events: ['pending_checkouts.unreadable', 'stripe_checkout.pending_checkout.missing'],
      },
    ];

    for (const { record, lose, events } of cases) {
      it(`makes a paid member on the site’s defaults when the record is ${record}`, async function () {
        const logged = [sinon.stub(logging, 'error'), sinon.stub(logging, 'warn')];
        const [chosen] = await createNewsletters([`Chosen, then ${record}`]);
        const email = `record-${record}@example.com`;
        const session = await startCheckout(email, {
          name: 'Forgotten Buyer',
          newsletters: choosing([chosen]),
        });
        await lose(session.metadata.ghost_checkout_id);

        await payFor(session);

        const member = await memberWith(email);
        assert.equal(member.status, 'paid');
        assert.notEqual(member.name, 'Forgotten Buyer');
        assert.deepEqual(idsOf(member.newsletters), await defaultNewsletterIds());
        // Ghost doesn't know how the buyer can sign in, so it sends the email that signs them in.
        await mockManager.assert.sentEmailEventually({
          to: email,
          subject: /Thank you for signing up/,
        });
        assert.deepEqual(signupsRead(), ['missing']);
        assert.deepEqual(
          logged
            .flatMap(({ args }) => args.map(([fields]) => fields?.event?.name))
            .filter((name) => /^(pending_checkouts|stripe_checkout\.pending_checkout)\./.test(name))
            .sort(),
          events,
        );
      });
    }
  });
});
