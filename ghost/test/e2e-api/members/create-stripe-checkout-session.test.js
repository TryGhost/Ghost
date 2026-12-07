const assert = require('node:assert/strict');
const querystring = require('querystring');
const sinon = require('sinon');
const logging = require('@tryghost/logging');
const {
  agentProvider,
  mockManager,
  fixtureManager,
  matchers,
} = require('../../utils/e2e-framework');
const nock = require('nock');
const { stripeMocker } = require('../../utils/e2e-framework-mock-manager');
const models = require('../../../core/server/models');
const membersService = require('../../../core/server/services/members');
const sentry = require('../../../core/shared/sentry');
const urlServiceUtils = require('../../utils/url-service-utils');
const urlUtils = require('../../../core/shared/url-utils').default;

let membersAgent, adminAgent;

async function getPost(id) {
  // eslint-disable-next-line dot-notation
  return await models['Post'].where('id', id).fetch({ require: true });
}

// The custom fields a shipping address and its recipient's name are saved into.
async function createShippingFields() {
  for (const field of [
    { name: 'Delivery address', type: 'address' },
    { name: 'Recipient name', type: 'short_text' },
  ]) {
    await adminAgent
      .post('/members/metafields/custom/')
      .body({ members_metafields: [field] })
      .expectStatus(201);
  }
}

// Shipping as the checkout config saves it, into the fields createShippingFields makes.
const shippingSettings = (over = {}) => ({
  collect: true,
  address: { custom_field_key: 'delivery_address' },
  name: { custom_field_key: 'recipient_name' },
  ...over,
});

describe('Create Stripe Checkout Session', function () {
  beforeAll(async function () {
    const agents = await agentProvider.getAgentsForMembers();
    membersAgent = agents.membersAgent;
    adminAgent = agents.adminAgent;

    await fixtureManager.init('posts', 'members');
    await adminAgent.loginAsOwner();
  });

  beforeEach(function () {
    mockManager.mockMail();
  });

  afterEach(function () {
    mockManager.restore();
  });

  it('Does not allow an unauthenticated request to create a checkout session for an existing paid member', async function () {
    const {
      body: { tiers },
    } = await adminAgent.get('/tiers/?include=monthly_price&yearly_price');

    const paidTier = tiers.find((tier) => tier.type === 'paid');

    await membersAgent
      .post('/api/create-stripe-checkout-session/')
      .body({
        customerEmail: 'paid@test.com',
        tierId: paidTier.id,
        cadence: 'month',
      })
      .expectStatus(403)
      .matchBodySnapshot({
        errors: [
          {
            id: matchers.anyUuid,
            code: 'CANNOT_CHECKOUT_WITH_EXISTING_SUBSCRIPTION',
          },
        ],
      })
      .matchHeaderSnapshot({
        etag: matchers.anyEtag,
      });
  });

  it('Does not allow an authenticated paid member to create another subscription', async function () {
    const {
      body: { tiers },
    } = await adminAgent.get('/tiers/?include=monthly_price&yearly_price');
    const paidTier = tiers.find((tier) => tier.type === 'paid');
    const member = await models.Member.findOne({ email: 'paid@test.com' });
    const identity = await membersService.api.getMemberIdentityToken(member.get('transient_id'));

    const { body } = await membersAgent
      .post('/api/create-stripe-checkout-session/')
      .body({ identity, tierId: paidTier.id, cadence: 'month' })
      .expectStatus(403);

    assert.equal(body.errors[0].code, 'CANNOT_CHECKOUT_WITH_EXISTING_SUBSCRIPTION');
  });

  it('Can create a checkout session when using offers', async function () {
    const {
      body: { tiers },
    } = await adminAgent.get('/tiers/?include=monthly_price&yearly_price');
    const paidTier = tiers.find((tier) => tier.type === 'paid');
    const {
      body: {
        offers: [offer],
      },
    } = await adminAgent.post('/offers/').body({
      offers: [
        {
          name: 'Test Offer',
          code: 'test-offer',
          cadence: 'month',
          status: 'active',
          currency: 'usd',
          type: 'percent',
          amount: 20,
          duration: 'once',
          duration_in_months: null,
          display_title: 'Test Offer',
          display_description: null,
          tier: {
            id: paidTier.id,
          },
        },
      ],
    });

    nock('https://api.stripe.com')
      .persist()
      .get(/v1\/.*/)
      .reply((uri) => {
        const [match, resource, id] = uri.match(/\/v1\/(\w+)\/(.+)\/?/) || [null];
        if (match) {
          if (resource === 'products') {
            return [
              200,
              {
                id,
                active: true,
              },
            ];
          }
          if (resource === 'prices') {
            return [
              200,
              {
                id,
                active: true,
                currency: 'usd',
                unit_amount: 500,
                recurring: {
                  interval: 'month',
                },
              },
            ];
          }
        }

        return [500];
      });

    nock('https://api.stripe.com')
      .persist()
      .post(/v1\/.*/)
      .reply((uri) => {
        if (uri === '/v1/checkout/sessions') {
          return [200, { id: 'cs_123', url: 'https://site.com' }];
        }

        if (uri === '/v1/coupons') {
          return [200, { id: 'coupon_123' }];
        }

        if (uri === '/v1/prices') {
          return [
            200,
            {
              id: 'price_1',
              active: true,
              currency: 'usd',
              unit_amount: 500,
              recurring: {
                interval: 'month',
              },
            },
          ];
        }

        return [500];
      });

    await membersAgent
      .post('/api/create-stripe-checkout-session/')
      .body({
        customerEmail: 'free@test.com',
        offerId: offer.id,
      })
      .expectStatus(200)
      .matchBodySnapshot()
      .matchHeaderSnapshot();
  });

  it('Can create a checkout session without passing a customerEmail', async function () {
    const {
      body: { tiers },
    } = await adminAgent.get('/tiers/?include=monthly_price&yearly_price');

    const paidTier = tiers.find((tier) => tier.type === 'paid');

    nock('https://api.stripe.com')
      .persist()
      .get(/v1\/.*/)
      .reply((uri) => {
        const [match, resource, id] = uri.match(/\/v1\/(\w+)\/(.+)\/?/) || [null];
        if (match) {
          if (resource === 'products') {
            return [
              200,
              {
                id,
                active: true,
              },
            ];
          }
          if (resource === 'prices') {
            return [
              200,
              {
                id,
                active: true,
                currency: 'usd',
                unit_amount: 500,
                recurring: {
                  interval: 'month',
                },
              },
            ];
          }
        }

        return [500];
      });

    nock('https://api.stripe.com')
      .persist()
      .post(/v1\/.*/)
      .reply((uri, body) => {
        if (uri === '/v1/checkout/sessions') {
          const bodyJSON = querystring.parse(body);
          // TODO: Actually work out what Stripe checks and when/how it errors
          if (Reflect.has(bodyJSON, 'customerEmail')) {
            return [400, { error: 'Invalid Email' }];
          }
          return [200, { id: 'cs_123', url: 'https://site.com' }];
        }

        if (uri === '/v1/prices') {
          return [
            200,
            {
              id: 'price_2',
              active: true,
              currency: 'usd',
              unit_amount: 500,
              recurring: {
                interval: 'month',
              },
            },
          ];
        }

        return [500];
      });

    await membersAgent
      .post('/api/create-stripe-checkout-session/')
      .body({
        tierId: paidTier.id,
        cadence: 'month',
      })
      .expectStatus(200)
      .matchBodySnapshot()
      .matchHeaderSnapshot();
  });

  it('Does allow to create a checkout session if the customerEmail is not associated with an existing member', async function () {
    const {
      body: { tiers },
    } = await adminAgent.get('/tiers/?include=monthly_price&yearly_price');

    const paidTier = tiers.find((tier) => tier.type === 'paid');

    nock('https://api.stripe.com')
      .persist()
      .get(/v1\/.*/)
      .reply((uri) => {
        const [match, resource, id] = uri.match(/\/v1\/(\w+)\/(.+)\/?/) || [null];
        if (match) {
          if (resource === 'products') {
            return [
              200,
              {
                id,
                active: true,
              },
            ];
          }
          if (resource === 'prices') {
            return [
              200,
              {
                id,
                active: true,
                currency: 'usd',
                unit_amount: 500,
                recurring: {
                  interval: 'month',
                },
              },
            ];
          }
        }

        return [500];
      });

    nock('https://api.stripe.com')
      .persist()
      .post(/v1\/.*/)
      .reply((uri) => {
        if (uri === '/v1/checkout/sessions') {
          return [200, { id: 'cs_123', url: 'https://site.com' }];
        }
        if (uri === '/v1/prices') {
          return [
            200,
            {
              id: 'price_3',
              active: true,
              currency: 'usd',
              unit_amount: 500,
              recurring: {
                interval: 'month',
              },
            },
          ];
        }

        return [500];
      });

    await membersAgent
      .post('/api/create-stripe-checkout-session/')
      .body({
        customerEmail: 'free@test.com',
        tierId: paidTier.id,
        cadence: 'month',
      })
      .expectStatus(200)
      .matchBodySnapshot()
      .matchHeaderSnapshot();
  });

  /**
   * When a checkout session is created with an urlHistory, we should convert it to an
   * attribution and check if that is set in the metadata of the stripe session
   */
  describe('Member attribution', function () {
    it('Does pass url attribution source to the subscription metadata', async function () {
      const {
        body: { tiers },
      } = await adminAgent.get('/tiers/?include=monthly_price&yearly_price');

      const paidTier = tiers.find((tier) => tier.type === 'paid');

      nock('https://api.stripe.com')
        .persist()
        .get(/v1\/.*/)
        .reply((uri) => {
          const [match, resource, id] = uri.match(/\/v1\/(\w+)\/(.+)\/?/) || [null];
          if (match) {
            if (resource === 'products') {
              return [
                200,
                {
                  id,
                  active: true,
                },
              ];
            }
            if (resource === 'prices') {
              return [
                200,
                {
                  id,
                  active: true,
                  currency: 'usd',
                  unit_amount: 500,
                  recurring: {
                    interval: 'month',
                  },
                },
              ];
            }
          }

          return [500];
        });

      const scope = nock('https://api.stripe.com')
        .persist()
        .post(/v1\/.*/)
        .reply((uri, body) => {
          if (uri === '/v1/checkout/sessions') {
            const parsed = new URLSearchParams(body);
            assert.equal(parsed.get('subscription_data[metadata][attribution_url]'), '/test');
            assert.equal(parsed.get('subscription_data[metadata][attribution_type]'), 'url');
            assert.equal(parsed.get('subscription_data[metadata][attribution_id]'), null);

            return [200, { id: 'cs_123', url: 'https://site.com' }];
          }
          if (uri === '/v1/prices') {
            return [
              200,
              {
                id: 'price_4',
                active: true,
                currency: 'usd',
                unit_amount: 500,
                recurring: {
                  interval: 'month',
                },
              },
            ];
          }

          return [500];
        });

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          customerEmail: 'attribution@test.com',
          tierId: paidTier.id,
          cadence: 'month',
          metadata: {
            urlHistory: [
              {
                path: '/test',
                time: Date.now(),
              },
            ],
          },
        })
        .expectStatus(200)
        .matchBodySnapshot()
        .matchHeaderSnapshot();

      assert.equal(scope.isDone(), true);
    });

    it('Does pass post attribution source to the subscription metadata', async function () {
      const post = await getPost(fixtureManager.get('posts', 0).id);
      const url = urlServiceUtils.urlFor(post, 'posts', { absolute: false });

      const {
        body: { tiers },
      } = await adminAgent.get('/tiers/?include=monthly_price&yearly_price');

      const paidTier = tiers.find((tier) => tier.type === 'paid');

      nock('https://api.stripe.com')
        .persist()
        .get(/v1\/.*/)
        .reply((uri) => {
          const [match, resource, id] = uri.match(/\/v1\/(\w+)\/(.+)\/?/) || [null];
          if (match) {
            if (resource === 'products') {
              return [
                200,
                {
                  id,
                  active: true,
                },
              ];
            }
            if (resource === 'prices') {
              return [
                200,
                {
                  id,
                  active: true,
                  currency: 'usd',
                  unit_amount: 50,
                  recurring: {
                    interval: 'month',
                  },
                },
              ];
            }
          }

          return [500];
        });

      const scope = nock('https://api.stripe.com')
        .persist()
        .post(/v1\/.*/)
        .reply((uri, body) => {
          if (uri === '/v1/checkout/sessions') {
            const parsed = new URLSearchParams(body);
            assert.equal(parsed.get('subscription_data[metadata][attribution_url]'), url);
            assert.equal(parsed.get('subscription_data[metadata][attribution_type]'), 'post');
            assert.equal(parsed.get('subscription_data[metadata][attribution_id]'), post.id);

            return [200, { id: 'cs_123', url: 'https://site.com' }];
          }
          if (uri === '/v1/prices') {
            return [
              200,
              {
                id: 'price_5',
                active: true,
                currency: 'usd',
                unit_amount: 500,
                recurring: {
                  interval: 'month',
                },
              },
            ];
          }

          return [500];
        });

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          customerEmail: 'attribution-post@test.com',
          tierId: paidTier.id,
          cadence: 'month',
          metadata: {
            urlHistory: [
              {
                path: url,
                time: Date.now(),
              },
            ],
          },
        })
        .expectStatus(200)
        .matchBodySnapshot()
        .matchHeaderSnapshot();

      assert.equal(scope.isDone(), true);
    });

    it('Ignores attribution_* values in metadata', async function () {
      const {
        body: { tiers },
      } = await adminAgent.get('/tiers/?include=monthly_price&yearly_price');

      const paidTier = tiers.find((tier) => tier.type === 'paid');

      nock('https://api.stripe.com')
        .persist()
        .get(/v1\/.*/)
        .reply((uri) => {
          const [match, resource, id] = uri.match(/\/v1\/(\w+)\/(.+)\/?/) || [null];
          if (match) {
            if (resource === 'products') {
              return [
                200,
                {
                  id,
                  active: true,
                },
              ];
            }
            if (resource === 'prices') {
              return [
                200,
                {
                  id,
                  active: true,
                  currency: 'usd',
                  unit_amount: 500,
                  recurring: {
                    interval: 'month',
                  },
                },
              ];
            }
          }

          return [500];
        });

      const scope = nock('https://api.stripe.com')
        .persist()
        .post(/v1\/.*/)
        .reply((uri, body) => {
          if (uri === '/v1/checkout/sessions') {
            const parsed = new URLSearchParams(body);
            assert.equal(parsed.get('subscription_data[metadata][attribution_url]'), null);
            assert.equal(parsed.get('subscription_data[metadata][attribution_type]'), null);
            assert.equal(parsed.get('subscription_data[metadata][attribution_id]'), null);

            return [200, { id: 'cs_123', url: 'https://site.com' }];
          }
          if (uri === '/v1/prices') {
            return [
              200,
              {
                id: 'price_6',
                active: true,
                currency: 'usd',
                unit_amount: 500,
                recurring: {
                  interval: 'month',
                },
              },
            ];
          }

          return [500];
        });

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          customerEmail: 'attribution-2@test.com',
          tierId: paidTier.id,
          cadence: 'month',
          metadata: {
            attribution_type: 'url',
            attribution_url: '/',
            attribution_id: null,
          },
        })
        .expectStatus(200)
        .matchBodySnapshot()
        .matchHeaderSnapshot();

      assert.equal(scope.isDone(), true);
    });

    it('Does pass UTM parameters to the subscription metadata', async function () {
      const {
        body: { tiers },
      } = await adminAgent.get('/tiers/?include=monthly_price&yearly_price');

      const paidTier = tiers.find((tier) => tier.type === 'paid');

      nock('https://api.stripe.com')
        .persist()
        .get(/v1\/.*/)
        .reply((uri) => {
          const [match, resource, id] = uri.match(/\/v1\/(\w+)\/(.+)\/?/) || [null];
          if (match) {
            if (resource === 'products') {
              return [
                200,
                {
                  id,
                  active: true,
                },
              ];
            }
            if (resource === 'prices') {
              return [
                200,
                {
                  id,
                  active: true,
                  currency: 'usd',
                  unit_amount: 500,
                  recurring: {
                    interval: 'month',
                  },
                },
              ];
            }
          }

          return [500];
        });

      const scope = nock('https://api.stripe.com')
        .persist()
        .post(/v1\/.*/)
        .reply((uri, body) => {
          if (uri === '/v1/checkout/sessions') {
            const parsed = new URLSearchParams(body);

            // Check UTM parameters are passed through
            assert.equal(parsed.get('subscription_data[metadata][utm_source]'), 'newsletter');
            assert.equal(parsed.get('subscription_data[metadata][utm_medium]'), 'email');
            assert.equal(parsed.get('subscription_data[metadata][utm_campaign]'), 'spring_sale');
            assert.equal(parsed.get('subscription_data[metadata][utm_term]'), 'ghost_pro');
            assert.equal(parsed.get('subscription_data[metadata][utm_content]'), 'header_link');

            return [200, { id: 'cs_123', url: 'https://site.com' }];
          }
          if (uri === '/v1/prices') {
            return [
              200,
              {
                id: 'price_7',
                active: true,
                currency: 'usd',
                unit_amount: 500,
                recurring: {
                  interval: 'month',
                },
              },
            ];
          }

          return [500];
        });

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({
          customerEmail: 'utm@test.com',
          tierId: paidTier.id,
          cadence: 'month',
          metadata: {
            urlHistory: [
              {
                path: '/pricing',
                time: Date.now(),
                referrerSource: 'google',
                referrerMedium: null,
                referrerUrl: null,
                utmSource: 'newsletter',
                utmMedium: 'email',
                utmCampaign: 'spring_sale',
                utmTerm: 'ghost_pro',
                utmContent: 'header_link',
              },
            ],
          },
        })
        .expectStatus(200)
        .matchBodySnapshot()
        .matchHeaderSnapshot();

      assert.equal(scope.isDone(), true);
    });
  });

  describe('Who can start a paid subscription', function () {
    let paidTier;
    const onSite = (path) => new URL(path, urlUtils.getSiteUrl()).href;

    beforeEach(async function () {
      mockManager.mockStripe();
      const {
        body: { tiers },
      } = await adminAgent.get('/tiers/');
      paidTier = tiers.find((tier) => tier.type === 'paid');
    });

    const startCheckout = (body) =>
      membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({ tierId: paidTier.id, cadence: 'month', ...body });

    async function identityOf(email) {
      const member = await models.Member.findOne({ email }, { require: true });
      return membersService.api.getMemberIdentityToken(member.get('transient_id'));
    }

    it('emails a paid member who isn’t signed in a link to sign in, back to the page they were on', async function () {
      const page = `${urlUtils.getSiteUrl()}some-post/`;

      await startCheckout({ customerEmail: 'paid@test.com' })
        .header('Referer', page)
        .expectStatus(403);

      const email = mockManager.assert.sentEmail({ to: 'paid@test.com' });
      assert.ok(email.html.includes(`r=${encodeURIComponent(page)}`));
    });

    it('emails the sign-in link to a paid member’s own address when the address typed differs in accents', async function () {
      // MySQL's default collation finds paid@test.com for this spelling, another mailbox
      await startCheckout({ customerEmail: 'paid@tést.com' }).expectStatus(403);

      mockManager.assert.sentEmailCount(1);
      mockManager.assert.sentEmail({ to: 'paid@test.com' });
    });

    it('refuses a paid member who isn’t signed in when their address is typed with spaces around it', async function () {
      await startCheckout({ customerEmail: '\u2003paid@test.com' }).expectStatus(403);

      mockManager.assert.sentEmail({ to: 'paid@test.com' });
    });

    for (const status of ['free', 'comped', 'gift']) {
      for (const signedIn of [true, false]) {
        it(`lets a ${status} member subscribe ${signedIn ? 'signed in' : 'by email'}`, async function () {
          const email = `${status}-${signedIn ? 'signed-in' : 'by-email'}@example.com`;
          await models.Member.add({ email, status, email_disabled: false });
          const sessions = stripeMocker.checkoutSessions.length;

          await startCheckout(
            signedIn ? { identity: await identityOf(email) } : { customerEmail: email },
          ).expectStatus(200);

          assert.equal(stripeMocker.checkoutSessions.length, sessions + 1);
          mockManager.assert.sentEmailCount(0);
        });
      }
    }

    describe('an identity that no longer names a member', function () {
      for (const victim of ['free@test.com', 'paid@test.com']) {
        it(`refuses it, and mints no sign-in link for ${victim}`, async function () {
          const email = `stale-${victim.split('@')[0]}@example.com`;
          const attacker = await models.Member.add({
            email,
            status: 'free',
            email_disabled: false,
          });
          const identity = await identityOf(email);
          await models.Member.edit({ email: `moved-${email}` }, { id: attacker.id });

          const tokens = (await models.SingleUseToken.findAll()).length;
          const sessions = stripeMocker.checkoutSessions.length;

          await startCheckout({ identity, customerEmail: victim }).expectStatus(401);

          assert.equal((await models.SingleUseToken.findAll()).length, tokens);
          assert.equal(stripeMocker.checkoutSessions.length, sessions);
          mockManager.assert.sentEmailCount(0);
        });
      }

      it('refuses an identity whose member was deleted', async function () {
        const email = 'stale-deleted@example.com';
        const member = await models.Member.add({ email, status: 'free', email_disabled: false });
        const identity = await identityOf(email);
        await models.Member.destroy({ id: member.id });

        const tokens = (await models.SingleUseToken.findAll()).length;

        await startCheckout({ identity, customerEmail: 'someone-new@example.com' }).expectStatus(
          401,
        );

        assert.equal((await models.SingleUseToken.findAll()).length, tokens);
      });
    });

    describe('return URLs', function () {
      const site = () => new URL(urlUtils.getSiteUrl());

      it.each([
        {
          given: 'same-origin URLs',
          successUrl: () => onSite('welcome?foo=bar'),
          cancelUrl: () => onSite('checkout-cancelled'),
          kept: { success: true, cancel: true },
        },
        {
          given: 'a cross-origin cancel URL',
          successUrl: () => onSite('welcome'),
          cancelUrl: () => 'https://external.example/steal',
          kept: { success: true, cancel: false },
        },
        {
          given: 'a cross-origin success URL',
          successUrl: () => 'https://external.example/steal',
          cancelUrl: () => onSite('checkout-cancelled'),
          kept: { success: false, cancel: true },
        },
        {
          given: 'a host that only ends with the site’s',
          successUrl: () => `${site().protocol}//evil${site().host}/welcome`,
          cancelUrl: () => `${site().protocol}//evil${site().host}/cancel`,
          kept: { success: false, cancel: false },
        },
        {
          given: 'malformed URLs',
          successUrl: () => 'not a url',
          cancelUrl: () => 'javascript:alert(1)',
          kept: { success: false, cancel: false },
        },
      ])(
        'sends Stripe only the return URLs on the site, given $given',
        async function ({ successUrl, cancelUrl, kept }) {
          await startCheckout({ successUrl: successUrl(), cancelUrl: cancelUrl() }).expectStatus(
            200,
          );

          const session = stripeMocker.checkoutSessions.at(-1);
          assert.equal(
            session.success_url,
            kept.success ? successUrl() : onSite('?stripe=success'),
          );
          assert.equal(session.cancel_url, kept.cancel ? cancelUrl() : onSite('?stripe=cancel'));
        },
      );
    });

    describe('a tier with a welcome page', function () {
      afterEach(async function () {
        await adminAgent
          .put(`/tiers/${paidTier.id}/`)
          .body({ tiers: [{ welcome_page_url: null }] })
          .expectStatus(200);
      });

      it('sends a signed-in member to the tier’s welcome page, and tells Portal where it is', async function () {
        await adminAgent
          .put(`/tiers/${paidTier.id}/`)
          .body({ tiers: [{ welcome_page_url: '/welcome-page/' }] })
          .expectStatus(200);

        const { body } = await startCheckout({
          identity: await identityOf('member1@test.com'),
        }).expectStatus(200);

        assert.equal(body.welcomePageUrl, '/welcome-page/');
        assert.equal(
          stripeMocker.checkoutSessions.at(-1).success_url,
          onSite('/welcome-page/?success=true&action=signup'),
        );
      });

      it('leaves Portal’s own success page for a tier without one', async function () {
        const { body } = await startCheckout({
          identity: await identityOf('member1@test.com'),
        }).expectStatus(200);

        assert.equal(body.welcomePageUrl, undefined);
      });
    });
  });

  describe('The publisher design', function () {
    const design = {
      button_color: '#ff5a1f',
      background_color: '#ffffff',
      border_style: 'pill',
      font_family: 'roboto_slab',
    };

    beforeEach(function () {
      mockManager.mockStripe();
    });

    afterEach(async function () {
      await models.Base.knex('stripe_checkout_config').del();
    });

    async function setDesign(value) {
      await adminAgent
        .put('/stripe/checkout/config/')
        .body({ checkout_config: [{ design: value }] })
        .expectStatus(200);
    }

    // Starts a paid tier checkout and returns the session Ghost sent to Stripe.
    async function startCheckout() {
      const {
        body: { tiers },
      } = await adminAgent.get('/tiers/');
      const paidTier = tiers.find((tier) => tier.type === 'paid');

      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({ tierId: paidTier.id, cadence: 'month' })
        .expectStatus(200);

      return stripeMocker.checkoutSessions.at(-1);
    }

    it('styles the checkout with the publisher design, and only once there is one', async function () {
      assert.equal((await startCheckout()).branding_settings, undefined);

      await setDesign({ customize: true, ...design });
      assert.deepEqual((await startCheckout()).branding_settings, design);

      await setDesign({ customize: false });
      assert.equal((await startCheckout()).branding_settings, undefined);
    });

    it('styles a card update with the publisher design', async function () {
      await setDesign({ customize: true, ...design });
      const member = await models.Member.findOne({ email: 'member1@test.com' }, { require: true });
      const identity = await membersService.api.getMemberIdentityToken(member.get('transient_id'));

      await membersAgent
        .post('/api/create-stripe-update-session/')
        .body({ identity })
        .expectStatus(200);

      const session = stripeMocker.checkoutSessions.at(-1);
      assert.equal(session.mode, 'setup');
      assert.deepEqual(session.branding_settings, design);
    });

    it('goes ahead unstyled when the saved design can no longer be read', async function () {
      await setDesign({ customize: true, ...design });
      await models.Base.knex('stripe_checkout_config').update({
        design: JSON.stringify({ ...design, font_family: 'a_font_stripe_dropped' }),
      });

      assert.equal((await startCheckout()).branding_settings, undefined);
    });
  });

  describe('Shipping address collection', function () {
    let paidTierId;

    beforeEach(async function () {
      mockManager.mockStripe();
      await createShippingFields();
      const {
        body: { tiers },
      } = await adminAgent.get('/tiers/');
      paidTierId = tiers.find((tier) => tier.type === 'paid').id;
    });

    afterEach(async function () {
      await models.Base.knex('stripe_checkout_config').del();
      await models.Base.knex('members_metafield_bindings').del();
      await models.Base.knex('tier_requirement_tiers').del();
      await models.Base.knex('tier_requirements').del();
      await models.Base.knex('members_metafields').del();
    });

    async function setShipping(shipping) {
      await adminAgent
        .put('/stripe/checkout/config/')
        .body({ checkout_config: [{ shipping }] })
        .expectStatus(200);
    }

    // Starts a checkout for the paid tier and returns the session Ghost sent to Stripe.
    async function startCheckout() {
      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({ tierId: paidTierId, cadence: 'month' })
        .expectStatus(200);

      return stripeMocker.checkoutSessions.at(-1);
    }

    it('asks for an address in the named countries', async function () {
      await setShipping(shippingSettings({ allowed_countries: ['GB', 'IE'] }));
      assert.deepEqual((await startCheckout()).shipping_address_collection, {
        allowed_countries: ['GB', 'IE'],
      });
    });

    it('offers every country Stripe ships to when none are named', async function () {
      await setShipping(shippingSettings());

      // The Stripe mock decodes a list this long as an object keyed by position.
      const countries = Object.values(
        (await startCheckout()).shipping_address_collection.allowed_countries,
      );
      assert.ok(countries.includes('GB'));
      assert.ok(countries.includes('US'));
      assert.ok(countries.length > 200);
    });

    // Archiving a field stops answers being saved into it, but never changes what buyers are
    // asked. Deleting one takes its binding with it, which switches shipping off.
    it('keeps asking while its fields are archived, and stops once one is deleted', async function () {
      await setShipping(shippingSettings());
      for (const key of ['recipient_name', 'delivery_address']) {
        await adminAgent
          .put(`/members/metafields/custom/${key}/`)
          .body({ members_metafields: [{ status: 'archived' }] })
          .expectStatus(200);
      }
      assert.ok((await startCheckout()).shipping_address_collection);

      await adminAgent.delete('/members/metafields/custom/delivery_address/').expectStatus(204);
      assert.equal((await startCheckout()).shipping_address_collection, undefined);
    });
  });

  describe('Phone number collection', function () {
    let paidTierId;

    beforeEach(async function () {
      mockManager.mockStripe();
      await adminAgent
        .post('/members/metafields/custom/')
        .body({ members_metafields: [{ name: 'Contact phone', type: 'phone' }] })
        .expectStatus(201);
      const {
        body: { tiers },
      } = await adminAgent.get('/tiers/');
      paidTierId = tiers.find((tier) => tier.type === 'paid').id;
    });

    afterEach(async function () {
      await models.Base.knex('stripe_checkout_config').del();
      await models.Base.knex('members_metafield_bindings').del();
      await models.Base.knex('tier_requirement_tiers').del();
      await models.Base.knex('tier_requirements').del();
      await models.Base.knex('members_metafields').del();
    });

    async function setCheckout(config) {
      await adminAgent
        .put('/stripe/checkout/config/')
        .body({ checkout_config: [config] })
        .expectStatus(200);
    }

    const collect = (over = {}) => ({
      phone: { collect: true, custom_field_key: 'contact_phone', ...over },
    });

    // Starts a checkout for the paid tier and returns the session Ghost sent to Stripe.
    async function startCheckout() {
      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({ tierId: paidTierId, cadence: 'month' })
        .expectStatus(200);

      return stripeMocker.checkoutSessions.at(-1);
    }

    it('keeps asking while its field is archived, and so does a preview of it', async function () {
      await setCheckout(collect());
      await adminAgent
        .put('/members/metafields/custom/contact_phone/')
        .body({ members_metafields: [{ status: 'archived' }] })
        .expectStatus(200);

      assert.deepEqual((await startCheckout()).phone_number_collection, { enabled: true });

      await adminAgent
        .post('/stripe/checkout/preview/')
        .body({
          checkout_preview: [{ tier_id: paidTierId, design: { customize: false }, ...collect() }],
        })
        .expectStatus(200);
      assert.deepEqual(stripeMocker.checkoutSessions.at(-1).phone_number_collection, {
        enabled: true,
      });
    });
  });

  // Automatic tax is a private beta flag, separate from the checkout settings. With it on, every
  // checkout that takes payment works out tax and lets a business buyer give a tax ID.
  describe('Stripe Automatic Tax', function () {
    let paidTierId;
    let stripeCustomerIds;

    beforeEach(async function () {
      mockManager.mockStripe();
      mockManager.mockLabsEnabled('stripeAutomaticTax');
      const {
        body: { tiers },
      } = await adminAgent.get('/tiers/');
      paidTierId = tiers.find((tier) => tier.type === 'paid').id;
      stripeCustomerIds = await models.Base.knex('members_stripe_customers').pluck('id');
    });

    afterEach(async function () {
      await models.Base.knex('stripe_checkout_config').del();
      await models.Base.knex('members_metafield_bindings').del();
      await models.Base.knex('tier_requirement_tiers').del();
      await models.Base.knex('tier_requirements').del();
      await models.Base.knex('members_metafields').del();
      // The Stripe customers made for members who checked out signed in.
      await models.Base.knex('members_stripe_customers').whereNotIn('id', stripeCustomerIds).del();
    });

    // Asks for a shipping address on every paid tier, saved into custom fields made for it.
    async function collectShipping() {
      await createShippingFields();
      await adminAgent
        .put('/stripe/checkout/config/')
        .body({ checkout_config: [{ shipping: shippingSettings() }] })
        .expectStatus(200);
    }

    // Starts a checkout for the paid tier, signed in as a free member when asked to, and
    // returns the session Ghost sent to Stripe. A member checking out signed in always has a
    // Stripe customer, made for them if they had none.
    async function startCheckout({ signedIn = false } = {}) {
      let identity;
      if (signedIn) {
        const member = await models.Member.findOne(
          { email: 'member1@test.com' },
          { require: true },
        );
        identity = await membersService.api.getMemberIdentityToken(member.get('transient_id'));
      }
      await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({ tierId: paidTierId, cadence: 'month', identity })
        .expectStatus(200);

      return stripeMocker.checkoutSessions.at(-1);
    }

    // The Stripe mock refuses what Stripe refuses, so a checkout opening is a checkout Stripe
    // would have created.
    it('offers a tax ID on every paid checkout, to buyers who are already Stripe customers too', async function () {
      assert.deepEqual((await startCheckout()).tax_id_collection, { enabled: true });

      const session = await startCheckout({ signedIn: true });
      assert.ok(session.customer);
      assert.deepEqual(session.automatic_tax, { enabled: true });
      assert.deepEqual(session.tax_id_collection, { enabled: true });
    });

    it('works out tax for a buyer who is already a Stripe customer on a checkout that asks for a shipping address', async function () {
      await collectShipping();

      const session = await startCheckout({ signedIn: true });
      assert.deepEqual(session.automatic_tax, { enabled: true });
      assert.deepEqual(session.tax_id_collection, { enabled: true });
      assert.ok(session.shipping_address_collection);
    });

    // What Stripe may save onto the customer follows what the checkout still asks for, so a
    // checkout that goes ahead without the shipping address doesn't save one.
    it('still works out tax for a buyer who is already a customer when Stripe refuses the shipping address', async function () {
      await collectShipping();
      stripeMocker.checkoutParamRefusal = {
        param: 'shipping_address_collection',
        error: {
          type: 'invalid_request_error',
          param: 'shipping_address_collection[allowed_countries]',
          message: 'Shipping address collection is not available.',
        },
      };

      const session = await startCheckout({ signedIn: true });
      assert.equal(session.shipping_address_collection, undefined);
      assert.deepEqual(session.automatic_tax, { enabled: true });
      assert.deepEqual(session.tax_id_collection, { enabled: true });
      assert.deepEqual(session.customer_update, { address: 'auto', name: 'auto' });
    });
  });

  describe('A checkout that can’t start', function () {
    let paidTierId;
    let freeTierId;

    beforeAll(async function () {
      const {
        body: { tiers },
      } = await adminAgent.get('/tiers/');
      paidTierId = tiers.find((tier) => tier.type === 'paid').id;
      freeTierId = tiers.find((tier) => tier.type === 'free').id;
    });

    beforeEach(function () {
      mockManager.mockStripe();
    });

    async function failedCheckout(body = {}) {
      const { body: response } = await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({ tierId: paidTierId, cadence: 'month', ...body })
        .expectStatus(400);
      return response.errors[0];
    }

    it('answers that an unknown tier doesn’t exist', async function () {
      const error = await failedCheckout({ tierId: '0123456789abcdef01234567' });
      assert.equal(error.message, 'This tier does not exist.');
    });

    it('refuses the free tier, leaving Stripe and the site’s Stripe products untouched', async function () {
      const stripeBefore = structuredClone({
        products: stripeMocker.products,
        prices: stripeMocker.prices,
        checkoutSessions: stripeMocker.checkoutSessions,
      });

      const error = await failedCheckout({ tierId: freeTierId });

      assert.equal(error.message, "This tier is free, so it can't be bought.");
      assert.deepEqual(
        {
          products: stripeMocker.products,
          prices: stripeMocker.prices,
          checkoutSessions: stripeMocker.checkoutSessions,
        },
        stripeBefore,
      );
      assert.equal(await models.StripeProduct.findOne({ product_id: freeTierId }), null);
    });

    it.each([
      ['a word', 'free'],
      ['an id too short', '0123456789abcdef'],
      ['a 12-character id', '0123456789ab'],
      ['an id that isn’t hex', 'zzzzzzzzzzzzzzzzzzzzzzzz'],
      ['a number', 123],
    ])(
      'answers that a tier named by %s doesn’t exist, logging the id it was sent',
      async function (_name, tierId) {
        sinon.stub(logging, 'error');

        const error = await failedCheckout({ tierId });

        assert.equal(error.message, 'This tier does not exist.');
        sinon.assert.calledWithMatch(logging.error, {
          event: { name: 'stripe_checkout.session.tier_not_found' },
          tier_id: tierId,
        });
      },
    );

    it('refuses on a site that hasn’t connected Stripe, as gift and donation checkouts do', async function () {
      mockManager.mockSetting('stripe_connect_publishable_key', null);
      mockManager.mockSetting('stripe_connect_secret_key', null);

      const { body } = await membersAgent
        .post('/api/create-stripe-checkout-session/')
        .body({ tierId: paidTierId, cadence: 'month' })
        .expectStatus(409);

      assert.equal(body.errors[0].message, 'This site is not accepting payments at the moment.');
      assert.deepEqual(stripeMocker.checkoutSessions, []);
    });

    it('answers that it couldn’t start a checkout Stripe failed', async function () {
      stripeMocker.checkoutSessionError = { type: 'api_error', message: 'Stripe is down' };

      assert.equal((await failedCheckout()).message, 'Unable to initiate checkout session');
    });

    const mistypedEmail = {
      type: 'invalid_request_error',
      code: 'email_invalid',
      param: 'customer_email',
      message: 'Invalid email address: buyer@example',
    };

    it('answers a buyer’s email Stripe refused with Stripe’s code', async function () {
      stripeMocker.checkoutSessionError = mistypedEmail;

      const error = await failedCheckout();
      assert.equal(error.message, 'Unable to initiate checkout session');
      assert.equal(error.code, 'email_invalid');
    });

    it.each([
      [
        'a parameter Ghost left out',
        {
          type: 'invalid_request_error',
          code: 'parameter_missing',
          param: 'currency',
          message: 'Missing required param: currency.',
        },
        ['stripe_checkout', 'StripeInvalidRequestError', 'parameter_missing', 'currency'],
      ],
      [
        'Stripe failing',
        { type: 'api_error', message: 'Stripe is down' },
        ['stripe_checkout', 'StripeAPIError', '', ''],
      ],
    ])(
      'reports %s to Sentry, grouped by the kind of Stripe error',
      async function (_name, error, fingerprint) {
        const captureException = sinon.stub(sentry, 'captureException');
        stripeMocker.checkoutSessionError = error;

        await failedCheckout();

        sinon.assert.calledOnceWithExactly(
          captureException,
          sinon.match({ message: error.message }),
          { fingerprint },
        );
      },
    );

    it.each([
      [
        'a Stripe account that can’t take live payments yet',
        {
          type: 'invalid_request_error',
          message: 'Your account cannot currently make live charges.',
        },
      ],
      ['an email address the buyer mistyped', mistypedEmail],
    ])('doesn’t report %s to Sentry', async function (_name, error) {
      const captureException = sinon.stub(sentry, 'captureException');
      stripeMocker.checkoutSessionError = error;

      await failedCheckout();

      sinon.assert.notCalled(captureException);
    });

    it('logs a buyer’s email Stripe refused without the address', async function () {
      const lines = [sinon.stub(logging, 'error'), sinon.stub(logging, 'warn')];
      stripeMocker.checkoutSessionError = mistypedEmail;

      await failedCheckout();

      const logged = lines
        .flatMap((stub) => stub.args)
        .flatMap(([line]) => (line?.err ? [logging.serializers.err(line.err)] : []));
      assert.ok(logged.some(({ message }) => message === 'Invalid email address: [redacted]'));
      assert.doesNotMatch(JSON.stringify(logged), /buyer@example/);
    });
  });
});
