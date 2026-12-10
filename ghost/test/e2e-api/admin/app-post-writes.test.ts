import assert from 'node:assert/strict';
import { appTokens, removeAppTokens } from '../../utils/app-reads';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');

// Apps get tokens from Better Auth's OAuth provider, so they work only under its engine
const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & {
  [method: string]: any;
};

type Resource = 'posts' | 'pages';

type Answer = {
  status: number;
  /** The refusal's code and message, when the write was refused */
  refusal?: [string, string];
  body: any;
};

const IN_A_YEAR = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
const IN_TWO_YEARS = new Date(Date.now() + 2 * 365 * 24 * 60 * 60 * 1000).toISOString();

const lacks = (scope: string): [string, string] => [
  'APP_SCOPE_REQUIRED',
  `This app was not approved for the ${scope} scope`,
];

// An app acting for the Owner is limited by its scopes alone, so it shows what each allows.
describe.skipIf(!isBetterAuth)('Post and page writes by an app acting for the Owner', function () {
  let agent: Agent;
  const knex = () => models.Base.knex;
  const tokenFor = appTokens(knex, () => fixtureManager.get('users', 0).id);

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users');
  });

  beforeEach(function () {
    agent.clearCookies();
  });

  afterAll(async function () {
    await removeAppTokens(knex());
  });

  async function answer(request: any, scopes: readonly string[]): Promise<Answer> {
    const response = await request.header('Authorization', await tokenFor(scopes));
    const error = response.body.errors?.[0];
    // Ghost rewords the refusal of a standard action, and gives the original as its context
    const reworded = error?.message.startsWith('Permission error');
    return {
      status: response.statusCode,
      body: response.body,
      ...(error ? { refusal: [error.code, reworded ? error.context : error.message] } : {}),
    };
  }

  /** A post or page as staff left it */
  async function existing(resource: Resource, fields: object = {}) {
    const model = await models.Post.add(
      { title: 'Written by staff', type: resource === 'posts' ? 'post' : 'page', ...fields },
      { context: { internal: true } },
    );
    return { id: model.id as string, updated_at: model.get('updated_at').toISOString() };
  }

  const stored = (id: string) => models.Post.findOne({ id, status: 'all' });

  for (const resource of ['posts', 'pages'] as const) {
    const one = resource === 'posts' ? 'post' : 'page';

    const create = (scopes: readonly string[], fields: object = {}) =>
      answer(
        agent.post(`${resource}/`).body({ [resource]: [{ title: 'By an app', ...fields }] }),
        scopes,
      );

    const edit = (
      scopes: readonly string[],
      target: { id: string; updated_at: string },
      fields: object,
    ) =>
      answer(
        agent
          .put(`${resource}/${target.id}/`)
          .body({ [resource]: [{ updated_at: target.updated_at, ...fields }] }),
        scopes,
      );

    describe(`The status of a ${one}`, function () {
      it('stays draft for an app approved for post:add alone', async function () {
        const created = await create(['post:add']);
        assert.equal(created.status, 201);
        assert.equal(created.body[resource][0].status, 'draft');

        for (const fields of [
          { status: 'published' },
          { status: 'scheduled', published_at: IN_A_YEAR },
        ]) {
          const refused = await create(['post:add'], fields);
          assert.equal(refused.status, 403);
          assert.deepEqual(refused.refusal, lacks('post:set_status'));
        }
      });

      it('is set on a new one by an app approved for post:set_status too', async function () {
        const created = await create(['post:add', 'post:set_status'], { status: 'published' });

        assert.equal(created.status, 201);
        assert.equal(created.body[resource][0].status, 'published');
      });

      it('is not changed by an app approved for post:edit alone', async function () {
        const draft = await existing(resource);
        const published = await existing(resource, { status: 'published' });

        for (const [target, fields] of [
          [draft, { status: 'published' }],
          [draft, { status: 'scheduled', published_at: IN_A_YEAR }],
          [published, { status: 'draft' }],
        ] as const) {
          const refused = await edit(['post:edit'], target, fields);
          assert.equal(refused.status, 403);
          assert.deepEqual(refused.refusal, lacks('post:set_status'));
        }
        assert.equal((await stored(draft.id)).get('status'), 'draft');
        assert.equal((await stored(published.id)).get('status'), 'published');
      });

      it('is changed by an app approved for post:set_status too', async function () {
        const scopes = ['post:edit', 'post:set_status'];
        const target = await existing(resource);

        const published = await edit(scopes, target, { status: 'published' });
        assert.equal(published.status, 200);
        const unpublished = await edit(scopes, published.body[resource][0], { status: 'draft' });
        assert.equal(unpublished.status, 200);
        const scheduled = await edit(scopes, unpublished.body[resource][0], {
          status: 'scheduled',
          published_at: IN_A_YEAR,
        });
        assert.equal(scheduled.status, 200);
        assert.equal((await stored(target.id)).get('status'), 'scheduled');
      });

      it('needs post:edit as well as post:set_status', async function () {
        const refused = await edit(['post:set_status'], await existing(resource), {
          status: 'published',
        });

        assert.equal(refused.status, 403);
        assert.deepEqual(refused.refusal, lacks('post:edit'));
      });

      it('can be sent back unchanged by an app approved for post:edit alone', async function () {
        for (const fields of [
          {},
          { status: 'published' },
          { status: 'scheduled', published_at: IN_A_YEAR },
        ]) {
          const target = await existing(resource, fields);
          const model = await stored(target.id);

          const edited = await edit(['post:edit'], target, {
            title: 'Retitled by an app',
            status: model.get('status'),
            published_at: model.get('published_at')?.toISOString() ?? null,
          });

          assert.equal(edited.status, 200, JSON.stringify(edited.body));
          assert.equal((await stored(target.id)).get('title'), 'Retitled by an app');
        }
      });
    });

    describe(`The date of a scheduled ${one}`, function () {
      it('is not moved by an app approved for post:edit alone', async function () {
        for (const publishedAt of [IN_TWO_YEARS, null]) {
          const target = await existing(resource, {
            status: 'scheduled',
            published_at: IN_A_YEAR,
          });

          const refused = await edit(['post:edit'], target, { published_at: publishedAt });

          assert.equal(refused.status, 403, String(publishedAt));
          assert.deepEqual(refused.refusal, lacks('post:set_status'));
          assert.equal(
            (await stored(target.id)).get('published_at').getFullYear(),
            new Date(IN_A_YEAR).getFullYear(),
          );
        }
      });

      it('is kept when sent in another form by an app approved for post:edit alone', async function () {
        const target = await existing(resource, { status: 'scheduled', published_at: IN_A_YEAR });
        const date = (await stored(target.id)).get('published_at') as Date;
        const offset = new Date(date.getTime() + 60 * 60 * 1000)
          .toISOString()
          .replace('Z', '+01:00');
        // Within the second Ghost stores
        const later = new Date(date.getTime() + 500).toISOString();

        for (const publishedAt of [offset, later]) {
          const edited = await edit(['post:edit'], target, {
            title: 'Retitled by an app',
            published_at: publishedAt,
          });

          assert.equal(edited.status, 200, `${publishedAt}: ${JSON.stringify(edited.body)}`);
          assert.deepEqual((await stored(target.id)).get('published_at'), date);
          target.updated_at = edited.body[resource][0].updated_at;
        }
      });

      it('is moved by an app approved for post:set_status too', async function () {
        const target = await existing(resource, { status: 'scheduled', published_at: IN_A_YEAR });

        const moved = await edit(['post:edit', 'post:set_status'], target, {
          published_at: IN_TWO_YEARS,
        });

        assert.equal(moved.status, 200);
        assert.equal(
          (await stored(target.id)).get('published_at').getFullYear(),
          new Date(IN_TWO_YEARS).getFullYear(),
        );
      });
    });
  }
});
