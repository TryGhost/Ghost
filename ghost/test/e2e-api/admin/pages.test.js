const assert = require('node:assert/strict');
const models = require('../../../core/server/models');
const metrics = require('@tryghost/metrics');
const sinon = require('sinon');
const {
  agentProvider,
  fixtureManager,
  mockManager,
  matchers,
} = require('../../utils/e2e-framework');
const {
  anyArray,
  anyBoolean,
  anyContentVersion,
  anyEtag,
  anyLocationFor,
  anyObject,
  anyObjectId,
  anyISODateTime,
  anyString,
  anyUuid,
  stringMatching,
} = matchers;

const tierSnapshot = {
  id: anyObjectId,
  created_at: anyISODateTime,
  updated_at: anyISODateTime,
};

const matchPageShallowIncludes = {
  id: anyObjectId,
  uuid: anyUuid,
  comment_id: anyString,
  url: anyString,
  authors: anyArray,
  primary_author: anyObject,
  tags: anyArray,
  primary_tag: anyObject,
  tiers: Array(2).fill(tierSnapshot),
  created_at: anyISODateTime,
  updated_at: anyISODateTime,
  published_at: anyISODateTime,
  show_title_and_feature_image: anyBoolean,
};

/** The `post-save-collision` metric is recorded after the response, so wait for it. */
async function collisionRecorded(recorded) {
  for (let attempt = 0; attempt < 250; attempt += 1) {
    const call = recorded.getCalls().find(({ args }) => args[0] === 'post-save-collision');
    if (call) {
      return call.args[1];
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  }
  assert.fail('no post-save-collision metric was recorded');
}

describe('Pages API', function () {
  let agent;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('posts');
    await agent.loginAsOwner();
  });

  afterEach(function () {
    mockManager.restore();
  });

  describe('Browse', function () {
    it('Rejects a filter on a restricted field', async function () {
      await agent
        .get('/pages/?filter=authors.password:abcd&limit=1')
        .expectStatus(400)
        .expect(({ body }) => {
          assert.equal(
            body.errors[0].context,
            'Error parsing filter Filtering by authors.password is not allowed.',
          );
        });
    });
  });

  describe('Create', function () {
    it('Can create a page with html', async function () {
      const page = {
        title: 'HTML test',
        html: '<p>Testing page creation with html</p>',
      };

      await agent
        .post('/pages/?source=html&formats=mobiledoc,lexical,html')
        .body({ pages: [page] })
        .expectStatus(201)
        .matchBodySnapshot({
          pages: [Object.assign({}, matchPageShallowIncludes, { published_at: null })],
        })
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
          location: anyLocationFor('pages'),
        });
    });
  });

  describe('Update', function () {
    it('Refuses a save from a stale copy as before, and records the collision', async function () {
      mockManager.mockLabsEnabled('editorLeaseV2');
      const recorded = sinon.stub(metrics, 'metric');
      try {
        const { body: created } = await agent
          .post('/pages/')
          .body({ pages: [{ title: 'Collision page' }] })
          .expectStatus(201);
        const { id } = created.pages[0];
        // The copy read here is 90 seconds old by the time it is saved.
        const stale = new Date(Date.now() - 90_000);
        stale.setMilliseconds(0);
        await models.Base.knex('posts').where('id', id).update({ updated_at: stale });
        await agent
          .put(`/pages/${id}/`)
          .body({ pages: [{ title: 'Saved elsewhere', updated_at: stale.toISOString() }] })
          .expectStatus(200);

        const { body } = await agent
          .put(`/pages/${id}/`)
          .body({ pages: [{ title: 'Saved from a stale copy', updated_at: stale.toISOString() }] })
          .expectStatus(409);

        assert.equal(body.errors[0].code, 'UPDATE_COLLISION');
        const [row] = await models.Base.knex('posts').where('id', id).select('title');
        assert.equal(row.title, 'Saved elsewhere');
        const { behindS, sinceLastSaveS, ...value } = await collisionRecorded(recorded);
        assert.ok(behindS >= 89 && behindS <= 92, `behindS was ${behindS}`);
        assert.ok(
          sinceLastSaveS >= 0 && sinceLastSaveS < 15,
          `sinceLastSaveS was ${sinceLastSaveS}`,
        );
        assert.deepEqual(value, {
          resource: 'page',
          actor: 'session',
          changedFields: ['title'],
          leaseFlag: true,
          sinceLastSave: 'under-15s',
          lastSaver: 'same-actor',
        });
      } finally {
        recorded.restore();
      }
    });

    it('Can modify show_title_and_feature_image property', async function () {
      const page = {
        title: 'Test Page',
        status: 'draft',
      };

      const { body: pageBody } = await agent
        .post('/pages/?formats=mobiledoc,lexical,html', {
          headers: {
            'content-type': 'application/json',
          },
        })
        .body({ pages: [page] })
        .expectStatus(201);

      const [pageResponse] = pageBody.pages;

      await agent
        .put(`/pages/${pageResponse.id}/?formats=mobiledoc,lexical,html`)
        .body({
          pages: [
            {
              id: pageResponse.id,
              show_title_and_feature_image: false, // default is true
              updated_at: pageResponse.updated_at, // satisfy collision detection
            },
          ],
        })
        .expectStatus(200)
        .matchBodySnapshot({
          pages: [
            Object.assign({}, matchPageShallowIncludes, {
              published_at: null,
              show_title_and_feature_image: false,
            }),
          ],
        })
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
          'x-cache-invalidate': stringMatching(
            /^\/p\/[a-z0-9-]+\/, \/p\/[a-z0-9-]+\/\?member_status=anonymous, \/p\/[a-z0-9-]+\/\?member_status=free, \/p\/[a-z0-9-]+\/\?member_status=paid$/,
          ),
        });
    });

    describe('Access', function () {
      describe('Visibility is set to tiers', function () {
        it('Saves only paid tiers', async function () {
          const page = {
            title: 'Test Page',
            status: 'draft',
          };

          const products = await models.Product.findAll();

          const freeTier = products.models[0];
          const paidTier = products.models[1];

          const { body: pageBody } = await agent
            .post('/pages/', {
              headers: {
                'content-type': 'application/json',
              },
            })
            .body({ pages: [page] })
            .expectStatus(201);

          const [pageResponse] = pageBody.pages;

          await agent
            .put(`/pages/${pageResponse.id}`)
            .body({
              pages: [
                {
                  id: pageResponse.id,
                  updated_at: pageResponse.updated_at,
                  visibility: 'tiers',
                  tiers: [{ id: freeTier.id }, { id: paidTier.id }],
                },
              ],
            })
            .expectStatus(200)
            .matchHeaderSnapshot({
              'content-version': anyContentVersion,
              etag: anyEtag,
              'x-cache-invalidate': stringMatching(
                /^\/p\/[a-z0-9-]+\/, \/p\/[a-z0-9-]+\/\?member_status=anonymous, \/p\/[a-z0-9-]+\/\?member_status=free, \/p\/[a-z0-9-]+\/\?member_status=paid$/,
              ),
            })
            .matchBodySnapshot({
              pages: [
                Object.assign({}, matchPageShallowIncludes, {
                  published_at: null,
                  tiers: [{ type: paidTier.get('type'), ...tierSnapshot }],
                }),
              ],
            });
        });
      });
    });
  });

  describe('Copy', function () {
    it('Can copy a page', async function () {
      const page = {
        title: 'Test Page',
        status: 'published',
        show_title_and_feature_image: false,
      };

      const { body: pageBody } = await agent
        .post('/pages/?formats=mobiledoc,lexical,html', {
          headers: {
            'content-type': 'application/json',
          },
        })
        .body({ pages: [page] })
        .expectStatus(201)
        .matchBodySnapshot({
          pages: [Object.assign({}, matchPageShallowIncludes)],
        });

      const [pageResponse] = pageBody.pages;

      await agent
        .post(`/pages/${pageResponse.id}/copy?formats=mobiledoc,lexical`)
        .expectStatus(201)
        .matchBodySnapshot({
          pages: [
            Object.assign({}, matchPageShallowIncludes, {
              published_at: null,
              show_title_and_feature_image: false,
            }),
          ],
        })
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
          location: anyLocationFor('pages'),
        });
    });
  });

  describe('Convert', function () {
    it('can convert a mobiledoc page to lexical', async function () {
      const mobiledoc = JSON.stringify({
        version: '0.3.1',
        ghostVersion: '4.0',
        markups: [],
        atoms: [],
        cards: [],
        sections: [[1, 'p', [[0, [], 0, 'This is some great content.']]]],
      });
      const expectedLexical = JSON.stringify({
        root: {
          children: [
            {
              children: [
                {
                  detail: 0,
                  format: 0,
                  mode: 'normal',
                  style: '',
                  text: 'This is some great content.',
                  type: 'text',
                  version: 1,
                },
              ],
              direction: 'ltr',
              format: '',
              indent: 0,
              type: 'paragraph',
              version: 1,
            },
          ],
          direction: 'ltr',
          format: '',
          indent: 0,
          type: 'root',
          version: 1,
        },
      });
      const pageData = {
        title: 'Test Post',
        status: 'published',
        mobiledoc: mobiledoc,
        lexical: null,
      };

      const { body: pageBody } = await agent
        .post('/pages/?formats=mobiledoc,lexical,html', {
          headers: {
            'content-type': 'application/json',
          },
        })
        .body({ pages: [pageData] })
        .expectStatus(201);

      const [pageResponse] = pageBody.pages;

      const convertedResponse = await agent
        .put(`/pages/${pageResponse.id}/?formats=mobiledoc,lexical,html&convert_to_lexical=true`)
        .body({ pages: [Object.assign({}, pageResponse)] })
        .expectStatus(200)
        .matchBodySnapshot({
          pages: [
            Object.assign({}, matchPageShallowIncludes, {
              lexical: expectedLexical,
              mobiledoc: null,
            }),
          ],
        })
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        });

      // rerunning the conversion against a converted post should not change it
      const convertedPage = convertedResponse.body.pages[0];
      const expectedConvertedLexical = convertedPage.lexical;
      await agent
        .put(`/pages/${pageResponse.id}/?formats=mobiledoc,lexical,html&convert_to_lexical=true`)
        .body({ pages: [Object.assign({}, convertedPage)] })
        .expectStatus(200)
        .matchBodySnapshot({
          pages: [
            Object.assign({}, matchPageShallowIncludes, {
              lexical: expectedConvertedLexical,
              mobiledoc: null,
            }),
          ],
        })
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        });
    });
  });
});
