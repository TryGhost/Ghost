import assert from 'node:assert/strict';
import { tiers } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';
import { tiers as contentTiers } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/content';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');

type Agent = {
  get(path: string): any;
  post(path: string): any;
  put(path: string): any;
  loginAsOwner(): Promise<void>;
};

type Tier = { id: string; type: string; requirements?: unknown[] };

// Tier records are strict objects, so parsing a response fails on any tier field missing from the
// record
const query = (include: readonly string[]) =>
  include.length ? `?include=${include.join(',')}` : '';

describe('Tier fields in Admin API responses', function () {
  let agent: Agent;
  let paidTier: Tier;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('members', 'posts');
    await agent.loginAsOwner();

    const { body } = await agent.get('tiers/').expectStatus(200);
    paidTier = body.tiers.find((tier: Tier) => tier.type === 'paid');

    // Every requirement, with each of its optional fields, so tiers list them
    const fields = [
      { name: 'Delivery address', type: 'address' },
      { name: 'Recipient name', type: 'short_text' },
      { name: 'Contact phone', type: 'phone' },
    ];
    for (const field of fields) {
      await agent
        .post('members/metafields/custom/')
        .body({ members_metafields: [field] })
        .expectStatus(201);
    }
    // A requirement includes the field it saves into only while members can read that field
    for (const key of ['delivery_address', 'recipient_name']) {
      await agent
        .put(`members/metafields/custom/${key}/`)
        .body({ members_metafields: [{ access: { member: 'read' } }] })
        .expectStatus(200);
    }
    await agent
      .put('stripe/checkout/config/')
      .body({
        checkout_config: [
          {
            shipping: {
              collect: true,
              allowed_countries: ['GB'],
              address: { custom_field_key: 'delivery_address' },
              name: { custom_field_key: 'recipient_name' },
            },
            phone: { collect: true, custom_field_key: 'contact_phone' },
          },
        ],
      })
      .expectStatus(200);
  });

  for (const include of [[], [...tiers.INCLUDES]]) {
    const named = include.length ? ` with ${include}` : '';

    it(`returns tiers as their record declares${named}`, async function () {
      const { body } = await agent.get(`tiers/${query(include)}`).expectStatus(200);

      assert.deepEqual(body.tiers.map((tier: Tier) => tier.type).sort(), ['free', 'paid']);
      tiers.responsesFor({ include }).browse.parse(body);
    });

    it(`returns a tier as its record declares${named}`, async function () {
      const { body } = await agent.get(`tiers/${paidTier.id}/${query(include)}`).expectStatus(200);

      tiers.responsesFor({ include }).read.parse(body);
    });
  }

  it('lists every requirement with each of its fields', async function () {
    const { body } = await agent
      .get(`tiers/${paidTier.id}/?include=requirements`)
      .expectStatus(200);

    const byName = (requirements: { name: string }[]) =>
      Object.fromEntries(requirements.map((requirement) => [requirement.name, requirement]));

    assert.deepEqual(byName(body.tiers[0].requirements), {
      shipping: {
        name: 'shipping',
        ports: {
          recipient: { port: 'checkout.shipping.name', field: 'custom.recipient_name' },
          address: { port: 'checkout.shipping.address', field: 'custom.delivery_address' },
        },
        countries: ['GB'],
      },
      phone: { name: 'phone', ports: { number: { port: 'checkout.phone' } } },
    });
  });

  it('returns an added and an edited tier as its record declares', async function () {
    const { body: added } = await agent
      .post('tiers/?include=requirements')
      .body({
        tiers: [
          {
            name: 'Every field',
            description: 'A description',
            welcome_page_url: '/welcome',
            visibility: 'public',
            monthly_price: 500,
            yearly_price: 5000,
            currency: 'usd',
            trial_days: 7,
            benefits: ['A benefit'],
          },
        ],
      })
      .expectStatus(201);
    const { body: edited } = await agent
      .put(`tiers/${added.tiers[0].id}/`)
      .body({ tiers: [{ description: 'Edited' }] })
      .expectStatus(200);

    tiers.responsesFor({ include: ['requirements'] }).add.parse(added);
    tiers.responses.edit.parse(edited);
  });

  it("returns a post's tiers as a post's tier record declares, whichever way it is gated", async function () {
    await agent
      .post('posts/')
      .body({ posts: [{ title: 'Tiered', visibility: 'tiers', tiers: [{ id: paidTier.id }] }] })
      .expectStatus(201);
    const { body } = await agent.get('posts/?include=tiers&limit=all').expectStatus(200);
    const visibilities = new Set(body.posts.map((post: { visibility: string }) => post.visibility));

    assert(visibilities.has('tiers') && visibilities.has('public'));
    for (const post of body.posts) {
      for (const tier of post.tiers) {
        contentTiers.postTierRecord.parse(tier);
      }
    }
  });
});
