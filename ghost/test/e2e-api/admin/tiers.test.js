const assert = require('node:assert/strict');
const {
  agentProvider,
  fixtureManager,
  mockManager,
  matchers,
} = require('../../utils/e2e-framework');
const models = require('../../../core/server/models/index');
const { anyContentVersion, anyEtag } = matchers;

describe('Tiers API', function () {
  let agent;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('members');
    await agent.loginAsOwner();
  });

  afterEach(function () {
    mockManager.restore();
  });

  it('Can browse Tiers', async function () {
    await agent
      .get('/tiers/')
      .expectStatus(200)
      .matchBodySnapshot({
        tiers: Array(2).fill({
          id: matchers.anyObjectId,
          created_at: matchers.anyISODateTime,
          updated_at: matchers.anyISODateTime,
        }),
      });
  });

  it('Errors when price is non-integer', async function () {
    const tier = {
      name: 'Blah',
      monthly_price: 99.99,
      currency: 'usd',
    };

    await agent
      .post('/tiers/')
      .body({ tiers: [tier] })
      .expectStatus(422)
      .matchBodySnapshot({
        errors: [
          {
            id: matchers.anyUuid,
          },
        ],
      });
  });

  it('Errors when price is negative', async function () {
    const tier = {
      name: 'Blah',
      monthly_price: -100,
      currency: 'usd',
    };

    await agent
      .post('/tiers/')
      .body({ tiers: [tier] })
      .expectStatus(422)
      .matchBodySnapshot({
        errors: [
          {
            id: matchers.anyUuid,
          },
        ],
      });
  });

  it('Errors when price is too large', async function () {
    const tier = {
      name: 'Blah',
      monthly_price: Number.MAX_SAFE_INTEGER,
      currency: 'usd',
    };

    await agent
      .post('/tiers/')
      .body({ tiers: [tier] })
      .expectStatus(422)
      .matchBodySnapshot({
        errors: [
          {
            id: matchers.anyUuid,
          },
        ],
      });
  });

  it('Can read Tiers', async function () {
    const {
      body: {
        tiers: [tier],
      },
    } = await agent.get('/tiers/');

    await agent.get(`/tiers/${tier.id}/`).expectStatus(200);
  });

  it('Answers 404 for an id no tier has', async function () {
    await agent.get('/tiers/abcdefabcdefabcdefabcdef/').expectStatus(404);
  });

  it('Can edit visibility', async function () {
    const {
      body: {
        tiers: [tier],
      },
    } = await agent.get('/tiers/?filter=type:paid&limit=1');

    const visibility = tier.visibility === 'none' ? 'public' : 'none';

    await agent
      .put(`/tiers/${tier.id}/`)
      .body({
        tiers: [
          {
            visibility,
          },
        ],
      })
      .expectStatus(200);

    const {
      body: {
        tiers: [updatedTier],
      },
    } = await agent.get(`/tiers/${tier.id}/`);

    assert(
      updatedTier.visibility === visibility,
      `The visibility of the Tier should have been updated to ${visibility}`,
    );
  });

  it('Can save with trial_days as null', async function () {
    const {
      body: {
        tiers: [tier],
      },
    } = await agent.get('/tiers/?limit=1');

    await agent
      .put(`/tiers/${tier.id}/`)
      .body({
        tiers: [
          {
            trial_days: null,
          },
        ],
      })
      .expectStatus(200);

    const {
      body: {
        tiers: [updatedTier],
      },
    } = await agent.get(`/tiers/${tier.id}/`);

    assert(updatedTier.trial_days === 0, `The trial_days should have been set to 0`);
  });

  it('Can edit tier properties and relations', async function () {
    const {
      body: {
        tiers: [tier],
      },
    } = await agent
      .get('/tiers/?filter=type:paid&limit=1')
      .expectStatus(200)
      .matchHeaderSnapshot({
        'content-version': anyContentVersion,
        etag: anyEtag,
      })
      .matchBodySnapshot({
        tiers: Array(1).fill({
          id: matchers.anyObjectId,
          created_at: matchers.anyISODateTime,
          updated_at: matchers.anyISODateTime,
        }),
      });

    await agent
      .put(`/tiers/${tier.id}/`)
      .body({
        tiers: [
          {
            description: 'Updated description',
            benefits: ['daily cat pictures', 'delicious avo toast'],
          },
        ],
      })
      .expectStatus(200);

    await agent
      .get(`/tiers/${tier.id}/`)
      .expectStatus(200)
      .matchHeaderSnapshot({
        'content-version': anyContentVersion,
        etag: anyEtag,
      })
      .matchBodySnapshot({
        tiers: Array(1).fill({
          id: matchers.anyObjectId,
          created_at: matchers.anyISODateTime,
          updated_at: matchers.anyISODateTime,
        }),
      });
  });

  it('Can create a new tier', async function () {
    const tier = {
      name: 'new premium tier',
      monthly_price: 100,
      currency: 'usd',
    };

    await agent
      .post('/tiers/')
      .body({ tiers: [tier] })
      .expectStatus(201)
      .matchBodySnapshot({
        tiers: Array(1).fill({
          id: matchers.anyObjectId,
          created_at: matchers.anyISODate,
          updated_at: matchers.anyISODateTime,
          name: 'new premium tier',
          slug: 'new-premium-tier',
          monthly_price: 100,
          currency: 'USD',
        }),
      });
  });

  it("Can update a benefit's capitalization", async function () {
    const tierData = {
      name: 'benefit test tier',
      monthly_price: 100,
      currency: 'usd',
      benefits: ['TEST BENEFIT'],
    };

    const {
      body: {
        tiers: [tier],
      },
    } = await agent
      .post('/tiers/')
      .body({ tiers: [tierData] })
      .expectStatus(201)
      .matchBodySnapshot({
        tiers: Array(1).fill({
          id: matchers.anyObjectId,
          created_at: matchers.anyISODate,
          updated_at: matchers.anyISODateTime,
          name: 'benefit test tier',
          slug: 'benefit-test-tier',
          monthly_price: 100,
          currency: 'USD',
        }),
      });

    await agent
      .put(`/tiers/${tier.id}/`)
      .body({
        tiers: [
          {
            benefits: ['Test benefit'],
          },
        ],
      })
      .expectStatus(200);

    await agent
      .get(`/tiers/${tier.id}/`)
      .expectStatus(200)
      .matchHeaderSnapshot({
        'content-version': anyContentVersion,
        etag: anyEtag,
      })
      .matchBodySnapshot({
        tiers: Array(1).fill({
          id: matchers.anyObjectId,
          created_at: matchers.anyISODate,
          updated_at: matchers.anyISODateTime,
          benefits: ['Test benefit'],
        }),
      });

    const benefit = await models.Benefit.findOne({ slug: 'test-benefit' });
    assert(benefit.attributes.name === 'Test benefit', 'The benefit should have been updated.');
    const previousBenefit = await models.Benefit.findOne({ slug: 'test-benefit-2' });
    assert(!previousBenefit, 'The previous benefit should have been overwritten');
  });

  it('Sets updated_at when a tier is edited', async function () {
    const tiersService = require('../../../core/server/services/tiers').default;
    const [{ id }] = await models.Base.knex('products').where({ type: 'paid' }).limit(1);
    const before = new Date('2020-01-01T00:00:00.000Z');
    await models.Base.knex('products').where({ id }).update({ updated_at: before });
    tiersService.service.repository.reload();

    const {
      body: {
        tiers: [edited],
      },
    } = await agent
      .put(`/tiers/${id}/`)
      .body({ tiers: [{ description: 'Edited to stamp updated_at' }] })
      .expectStatus(200);

    assert.ok(new Date(edited.updated_at) > before, 'The response should carry the new date');
    const [row] = await models.Base.knex('products').where({ id });
    assert.ok(new Date(row.updated_at) > before, 'The database should hold the new date');

    const {
      body: {
        tiers: [read],
      },
    } = await agent.get(`/tiers/${id}/`).expectStatus(200);
    assert.equal(read.updated_at, edited.updated_at);
  });

  it('Can save tiers that share benefits concurrently', async function () {
    const benefits = Array.from({ length: 10 }, (_, i) => `Shared benefit ${i}`);

    const tierIds = [];
    for (const name of ['shared a', 'shared b', 'shared c', 'shared d']) {
      const { body } = await agent
        .post('/tiers/')
        .body({ tiers: [{ name, monthly_price: 100, currency: 'usd', benefits }] })
        .expectStatus(201);
      tierIds.push(body.tiers[0].id);
    }

    const statuses = [];
    for (let round = 0; round < 10; round++) {
      statuses.push(
        ...(await Promise.all(
          tierIds.map(async (id) => {
            const res = await agent.put(`/tiers/${id}/`).body({ tiers: [{ benefits }] });
            return res.statusCode;
          }),
        )),
      );
    }

    assert.deepEqual(
      statuses.filter((status) => status !== 200),
      [],
    );
  });
});
