import { readSchema } from '../../../core/server/auth/policy/read-rules';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const configUtils = require('../../utils/config-utils');

const publicUser = readSchema({ surface: 'content' }, 'user');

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
    it(`returns authors in the public shape of the read rule${query && ` with ${query}`}`, async function () {
      const { body } = await agent.get(`authors/${query}`).expectStatus(200);

      expect(body.authors.length).toBeGreaterThan(0);
      for (const author of body.authors) {
        publicUser.parse(author);
      }
    });
  }

  it('returns post authors in the public shape of the read rule', async function () {
    const { body } = await agent.get('posts/?include=authors&limit=3').expectStatus(200);

    for (const post of body.posts) {
      for (const author of [...post.authors, post.primary_author]) {
        publicUser.parse(author);
      }
    }
  });
});
