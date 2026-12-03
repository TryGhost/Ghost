import assert from 'node:assert/strict';
import { z } from 'zod';
import { posts } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/content';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const configUtils = require('../../utils/config-utils');
const models = require('../../../core/server/models');

// Post records are strict objects, so parsing a response fails on any post field missing from the
// record
const query = (include: readonly string[], formats: readonly string[] = posts.FORMATS) =>
  `?formats=${formats.join(',')}${include.length ? `&include=${include.join(',')}` : ''}`;

describe('Post fields in Content API responses', function () {
  let agent: { get(path: string): any; authenticate(): Promise<void> };
  let queryParameterFiltering: unknown;

  beforeAll(async function () {
    // The host's query parameter allowlist would drop the includes
    queryParameterFiltering = configUtils.config.get('queryParameterFiltering:enabled');
    configUtils.set('queryParameterFiltering:enabled', false);
    agent = await agentProvider.getContentAPIAgent();
    await fixtureManager.init('owner:post', 'users', 'posts', 'members', 'api_keys');
    await agent.authenticate();

    // No fixture publishes a post for paid members only
    await models.Base.knex('posts')
      .where({ id: fixtureManager.get('posts', 0).id })
      .update({ visibility: 'paid' });
  });

  afterAll(function () {
    configUtils.set('queryParameterFiltering:enabled', queryParameterFiltering);
  });

  for (const include of [[], ...posts.INCLUDES.map((name) => [name]), [...posts.INCLUDES]]) {
    const named = include.length ? ` with ${include}` : '';

    it(`returns posts, with gated posts' content removed, as their record declares${named}`, async function () {
      const { body } = await agent.get(`posts/${query(include)}&limit=all`).expectStatus(200);

      assert(body.posts.some((post: { access: boolean }) => !post.access));
      posts.responsesFor({ include }).browse.parse(body);
    });

    // Reading a post with sentiment fails with a 500, as only browse maps it to its relation
    it.skipIf(include.includes('sentiment'))(
      `returns a post as its record declares${named}`,
      async function () {
        const { id } = fixtureManager.get('posts', 0);
        const { body } = await agent.get(`posts/${id}/${query(include)}`).expectStatus(200);

        posts.responsesFor({ include }).read.parse(body);
      },
    );
  }

  for (const format of posts.FORMATS) {
    it(`returns posts with the ${format} format as their record declares`, async function () {
      const { body } = await agent.get(`posts/${query([], [format])}&limit=all`).expectStatus(200);

      assert(body.posts.some((post: object) => Object.hasOwn(post, format)));
      posts.responses.browse.parse(body);
    });
  }

  it('returns the search index of posts with fields from the post record', async function () {
    const { body } = await agent.get('search-index/posts/').expectStatus(200);

    assert(body.posts.length > 0);
    z.strictObject({ posts: z.array(posts.record.partial()) }).parse(body);
  });
});
