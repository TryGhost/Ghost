import assert from 'node:assert/strict';
import { authors } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/content';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const configUtils = require('../../utils/config-utils');

// Parsing checks that the response has every field the record declares. A field the record
// doesn't declare is removed from the response, so the parse can't catch one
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

  for (const include of [[], [...authors.INCLUDES]]) {
    it(`returns authors as their record declares${include.length ? ` with ${include}` : ''}`, async function () {
      const query = include.length ? `?include=${include.join(',')}` : '';
      const { body } = await agent.get(`authors/${query}`).expectStatus(200);

      expect(body.authors.length).toBeGreaterThan(0);
      authors.responsesFor({ include }).browse.parse(body);
    });
  }

  it('returns post authors and the primary author as the authors endpoint returns them', async function () {
    const { body } = await agent.get('posts/?include=authors&limit=1').expectStatus(200);
    const [post] = body.posts;

    expect(post.authors.length).toBeGreaterThan(0);
    for (const author of [...post.authors, post.primary_author]) {
      const { body: read } = await agent.get(`authors/${author.id}/`).expectStatus(200);
      authors.responses.read.parse(read);
      assert.deepEqual(author, read.authors[0]);
    }
  });
});
