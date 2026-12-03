import assert from 'node:assert/strict';
import { tiers } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/content';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const configUtils = require('../../utils/config-utils');

// Tier records are strict objects, so parsing a response fails on any tier field missing from the
// record
describe('Tier fields in Content API responses', function () {
  let agent: { get(path: string): any; authenticate(): Promise<void> };
  let queryParameterFiltering: unknown;

  beforeAll(async function () {
    // The host's query parameter allowlist would drop the includes
    queryParameterFiltering = configUtils.config.get('queryParameterFiltering:enabled');
    configUtils.set('queryParameterFiltering:enabled', false);
    agent = await agentProvider.getContentAPIAgent();
    await fixtureManager.init('members', 'posts', 'api_keys');
    await agent.authenticate();
  });

  afterAll(function () {
    configUtils.set('queryParameterFiltering:enabled', queryParameterFiltering);
  });

  for (const include of [[], [...tiers.INCLUDES]]) {
    const query = include.length ? `?include=${include.join(',')}` : '';
    const named = include.length ? ` with ${include}` : '';

    it(`returns tiers as their record declares${named}`, async function () {
      const { body } = await agent.get(`tiers/${query}`).expectStatus(200);

      assert.deepEqual(body.tiers.map((tier: { type: string }) => tier.type).sort(), [
        'free',
        'paid',
      ]);
      tiers.responsesFor({ include }).browse.parse(body);
    });
  }

  it("returns a post's tiers as a post's tier record declares", async function () {
    const { body } = await agent.get('posts/?include=tiers&limit=all').expectStatus(200);

    assert(body.posts.some((post: { tiers: unknown[] }) => post.tiers.length));
    for (const post of body.posts) {
      for (const tier of post.tiers) {
        tiers.postTierRecord.parse(tier);
      }
    }
  });
});
