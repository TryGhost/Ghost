import assert from 'node:assert/strict';
import { tags } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/content';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const configUtils = require('../../utils/config-utils');

// Tag records are strict objects, so parsing a response fails on any tag field missing from the
// record
describe('Tag fields in Content API responses', function () {
  let agent: { get(path: string): any; authenticate(): Promise<void> };
  let queryParameterFiltering: unknown;

  beforeAll(async function () {
    // The host's query parameter allowlist would drop the includes
    queryParameterFiltering = configUtils.config.get('queryParameterFiltering:enabled');
    configUtils.set('queryParameterFiltering:enabled', false);
    agent = await agentProvider.getContentAPIAgent();
    await fixtureManager.init('owner:post', 'users', 'posts', 'api_keys');
    await agent.authenticate();
  });

  afterAll(function () {
    configUtils.set('queryParameterFiltering:enabled', queryParameterFiltering);
  });

  for (const include of [[], [...tags.INCLUDES]]) {
    const query = include.length ? `?include=${include.join(',')}` : '';
    const named = include.length ? ` with ${include}` : '';

    it(`returns tags as their record declares${named}`, async function () {
      const { body } = await agent.get(`tags/${query}`).expectStatus(200);

      assert(body.tags.length > 0);
      tags.responsesFor({ include }).browse.parse(body);
    });

    it(`returns a tag as its record declares${named}`, async function () {
      const { body: browsed } = await agent.get('tags/?limit=1').expectStatus(200);
      const { body } = await agent.get(`tags/${browsed.tags[0].id}/${query}`).expectStatus(200);

      tags.responsesFor({ include }).read.parse(body);
    });
  }

  it('returns post tags as their record declares, and the primary tag as the tags endpoint returns it', async function () {
    const { body } = await agent.get('posts/?include=tags&limit=all').expectStatus(200);
    const tagged = body.posts.filter((post: { tags: unknown[] }) => post.tags.length);

    assert(tagged.length > 0);
    for (const post of tagged) {
      for (const tag of post.tags) {
        tags.record.parse(tag);
      }
      if (post.primary_tag) {
        const { body: read } = await agent.get(`tags/${post.primary_tag.id}/`).expectStatus(200);
        assert.deepEqual(post.primary_tag, read.tags[0]);
      }
    }
  });
});
