import assert from 'node:assert/strict';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const models = require('../../../core/server/models');
const api = require('../../../core/server/api/endpoints');
const configUtils = require('../../utils/config-utils');

type Agent = Awaited<ReturnType<typeof agentProvider.getContentAPIAgent>>;

const resources = {
  posts: () =>
    models.Base.knex('posts').where({ type: 'post', status: 'published' }).orderBy('slug'),
  tags: () => models.Base.knex('tags').where({ visibility: 'public' }).orderBy('slug'),
};

describe('Content API filter query shapes', function () {
  let agent: Agent;

  let queryParameterFiltering: unknown;

  beforeAll(async function () {
    queryParameterFiltering = configUtils.config.get('queryParameterFiltering:enabled');
    configUtils.set('queryParameterFiltering:enabled', false);
    agent = await agentProvider.getContentAPIAgent();
    await fixtureManager.init('api_keys', 'users', 'posts');
    await agent.authenticate();
  });

  afterAll(function () {
    configUtils.set('queryParameterFiltering:enabled', queryParameterFiltering);
  });

  async function slugsOf(resource: string, query: string): Promise<string[]> {
    const { body } = await agent.get(`${resource}/?limit=all&${query}`).expectStatus(200);
    return body[resource].map(({ slug }: { slug: string }) => slug).sort();
  }

  for (const [resource, rows] of Object.entries(resources)) {
    describe(resource, function () {
      let slugs: string[];

      beforeAll(async function () {
        slugs = (await rows().limit(3).pluck('slug')).sort();
        assert.equal(slugs.length, 3);
      });

      const filter = (...parts: string[]) =>
        parts.map((part) => `filter=${encodeURIComponent(part)}`).join('&');

      it('returns the records one filter text names', async function () {
        assert.deepEqual(await slugsOf(resource, filter(`slug:${slugs[0]}`)), [slugs[0]]);
      });

      it('returns every record for an empty filter', async function () {
        assert.deepEqual(await slugsOf(resource, 'filter='), await slugsOf(resource, ''));
      });

      it('returns the records either of two repeated filters names', async function () {
        assert.deepEqual(
          await slugsOf(resource, filter(`slug:${slugs[0]}`, `slug:${slugs[1]}`)),
          slugs.slice(0, 2),
        );
      });

      it('returns the records any of three repeated filters names', async function () {
        assert.deepEqual(
          await slugsOf(resource, filter(...slugs.map((slug) => `slug:${slug}`))),
          slugs,
        );
      });

      it('returns the records an in-process filter that reads as filter text names', async function () {
        const response = await api[`${resource}Public`].browse({
          filter: { toString: () => `slug:${slugs[0]}` },
          limit: 'all',
          context: {},
        });
        assert.deepEqual(
          response[resource].map(({ slug }: { slug: string }) => slug),
          [slugs[0]],
        );
      });

      const refused: Array<[string, () => string, string]> = [
        ['text that does not parse', () => filter('slug:'), 'FILTER_SYNTAX'],
        [
          'a repeated filter with an empty part',
          () => filter(`slug:${slugs[0]}`, ''),
          'FILTER_NOT_TEXT',
        ],
        [
          'a filter given as an object',
          () => `filter[slug]=${encodeURIComponent(slugs[0])}`,
          'FILTER_SYNTAX',
        ],
      ];

      for (const [shape, query, code] of refused) {
        it(`refuses ${shape} with ${code}`, async function () {
          const { body } = await agent.get(`${resource}/?${query()}`).expectStatus(400);
          assert.match(body.errors[0].context, /^Error parsing filter/);
          assert.equal(body.errors[0].code, code);
        });
      }

      it('refuses a filter that cannot be turned into text as invalid', async function () {
        const { body } = await agent.get(`${resource}/?filter[toString]=x`).expectStatus(422);
        assert.equal(body.errors[0].type, 'ValidationError');
      });
    });
  }
});
