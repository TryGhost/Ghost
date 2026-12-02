import { responseSchema } from '../../../core/server/api/endpoints/utils/serializers/output/schemas';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const configUtils = require('../../utils/config-utils');

// Users in the response schema are strict objects, so parsing a response fails on any user field
// missing from the schema
const contentResponse = responseSchema({ api: 'content' });

describe('User fields in Content API responses', function () {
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

  for (const query of ['', '?include=count.posts']) {
    it(`returns authors in the Content API response schema${query && ` with ${query}`}`, async function () {
      const { body } = await agent.get(`authors/${query}`).expectStatus(200);

      expect(body.authors.length).toBeGreaterThan(0);
      contentResponse.parse(body);
    });
  }

  it('returns post authors in the Content API response schema', async function () {
    const { body } = await agent.get('posts/?include=authors&limit=3').expectStatus(200);

    expect(body.posts[0].authors.length).toBeGreaterThan(0);
    expect(body.posts[0].primary_author).toBeTruthy();
    contentResponse.parse(body);
  });
});
