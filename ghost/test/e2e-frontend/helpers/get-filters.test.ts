import assert from 'node:assert/strict';
import sinon from 'sinon';

const testUtils = require('../../utils');
const models = require('../../../core/server/models');
const get = require('../../../core/frontend/helpers/get');
const concat = require('../../../core/frontend/helpers/concat');
const logging = require('@tryghost/logging');

type Resource = 'posts' | 'pages' | 'tags' | 'authors' | 'tiers' | 'newsletters';

const knex = () => models.Base.knex;

const records: Record<Resource, () => Promise<string>> = {
  posts: () =>
    knex()('posts')
      .where({ type: 'post', status: 'published', visibility: 'public' })
      .orderBy('slug')
      .first()
      .then((row: { slug: string }) => row.slug),
  pages: () =>
    knex()('posts')
      .where({ type: 'page', status: 'published', visibility: 'public' })
      .orderBy('slug')
      .first()
      .then((row: { slug: string }) => row.slug),
  tags: () =>
    knex()('tags')
      .where({ visibility: 'public' })
      .orderBy('slug')
      .first()
      .then((row: { slug: string }) => row.slug),
  authors: () =>
    knex()('users')
      .join('posts_authors', 'posts_authors.author_id', 'users.id')
      .join('posts', 'posts.id', 'posts_authors.post_id')
      .where({ 'posts.status': 'published', 'posts.type': 'post' })
      .orderBy('users.slug')
      .first('users.slug')
      .then((row: { slug: string }) => row.slug),
  tiers: () =>
    knex()('products')
      .where({ active: true })
      .orderBy('slug')
      .first()
      .then((row: { slug: string }) => row.slug),
  newsletters: () =>
    knex()('newsletters')
      .where({ status: 'active' })
      .orderBy('slug')
      .first()
      .then((row: { slug: string }) => row.slug),
};

const filters: Array<[string, (slug: string) => unknown, boolean]> = [
  ['a literal filter', (slug) => `slug:${slug}`, true],
  ['a filter with a path placeholder', () => 'slug:{{target.slug}}', true],
  ['a filter built with concat', (slug) => concat('slug:', slug, { hash: {} }), true],
  ['no filter', () => undefined, false],
];

describe('e2e {{#get}} filters from templates', function () {
  beforeAll(async function () {
    await testUtils.startGhost({ backend: true, frontend: false });
    await testUtils.initFixtures('posts');
  });

  afterEach(function () {
    sinon.restore();
  });

  for (const resource of Object.keys(records) as Resource[]) {
    describe(resource, function () {
      for (const [way, filterFor, narrows] of filters) {
        it(`returns the ${resource} ${way} selects`, async function () {
          const slug = await records[resource]();
          const fn = sinon.spy();
          const inverse = sinon.spy();
          const filter = filterFor(slug);

          await get.call({ target: { slug } }, resource, {
            hash: { limit: '100', ...(filter === undefined ? {} : { filter }) },
            data: {},
            locals: { root: { _locals: {} } },
            fn,
            inverse,
          });

          sinon.assert.notCalled(inverse);
          const slugs = fn.firstCall.args[0][resource].map(
            ({ slug: found }: { slug: string }) => found,
          );
          if (narrows) {
            assert.deepEqual(slugs, [slug]);
          } else {
            assert.ok(slugs.includes(slug));
          }
        });
      }
    });
  }

  it('logs the cause, the resource and the filter of a filter it fails on', async function () {
    const error = sinon.stub(logging, 'error');

    await get.call({}, 'posts', {
      hash: { filter: 'slug:' },
      data: {},
      locals: { root: { _locals: {} } },
      fn: sinon.spy(),
      inverse: sinon.spy(),
    });

    sinon.assert.calledOnceWithMatch(error, sinon.match({ code: 'FILTER_SYNTAX' }), {
      helper: 'get',
      resource: 'posts',
      filter: 'slug:',
    });
  });
});
