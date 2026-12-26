import assert from 'node:assert/strict';
import { appTokens, removeAppTokens } from '../../utils/app-reads';
import { agentProvider, fixtureManager, mockManager } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const { waitForEmailStatus } = require('../../utils/batch-email-utils');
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
    await fixtureManager.init('users', 'newsletters', 'members:newsletters');
  });

  beforeEach(function () {
    agent.clearCookies();
  });

  afterEach(function () {
    mockManager.restore();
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
  describe('Emailing a post', function () {
    const publishing = ['post:edit', 'post:set_status'];
    const sending = [...publishing, 'post:send_newsletter'];
    const newsletter = () => fixtureManager.get('newsletters', 0);

    const edit = (
      scopes: readonly string[],
      target: { id: string; updated_at: string },
      fields: object,
      query = '',
    ) =>
      answer(
        agent
          .put(`posts/${target.id}/${query}`)
          .body({ posts: [{ updated_at: target.updated_at, ...fields }] }),
        scopes,
      );

    /** A post staff gave a newsletter, to go out when it is published */
    async function withNewsletter(fields: object = {}) {
      const target = await existing('posts', fields);
      await knex()('posts').where({ id: target.id }).update({ newsletter_id: newsletter().id });
      return target;
    }

    const emailsOf = (id: string) => knex()('emails').where({ post_id: id });
    const emailOnly = async (id: string) =>
      Boolean((await knex()('posts_meta').where({ post_id: id }).first())?.email_only);

    it('is refused an app that names a newsletter without post:send_newsletter', async function () {
      const target = await existing('posts');

      const refused = await edit(
        publishing,
        target,
        { status: 'published' },
        `?newsletter=${newsletter().slug}`,
      );

      assert.equal(refused.status, 403);
      assert.deepEqual(refused.refusal, lacks('post:send_newsletter'));
      assert.equal((await stored(target.id)).get('status'), 'draft');
      assert.deepEqual(await emailsOf(target.id), []);
    });

    it('is refused an app that publishes a scheduled post staff gave a newsletter', async function () {
      const target = await withNewsletter({ status: 'scheduled', published_at: IN_A_YEAR });

      for (const fields of [{ status: 'published' }, { published_at: IN_TWO_YEARS }]) {
        const refused = await edit(publishing, target, fields);
        assert.equal(refused.status, 403);
        assert.deepEqual(refused.refusal, lacks('post:send_newsletter'));
      }
      assert.equal((await stored(target.id)).get('status'), 'scheduled');
      assert.deepEqual(await emailsOf(target.id), []);
    });

    it('leaves such a post editable, and unscheduled by an app with post:set_status', async function () {
      const target = await withNewsletter({ status: 'scheduled', published_at: IN_A_YEAR });

      const retitled = await edit(['post:edit'], target, { title: 'Retitled by an app' });
      assert.equal(retitled.status, 200);
      const unscheduled = await edit(publishing, retitled.body.posts[0], { status: 'draft' });
      assert.equal(unscheduled.status, 200);
      assert.equal((await stored(target.id)).get('status'), 'draft');
    });

    it('is refused an app that names an audience alone without post:send_newsletter', async function () {
      const target = await existing('posts');

      const refused = await edit(publishing, target, {}, '?email_segment=status:free');

      assert.equal(refused.status, 403);
      assert.deepEqual(refused.refusal, lacks('post:send_newsletter'));
    });

    it('keeps its newsletter and audience when an app names others in the body', async function () {
      const scheduled = await withNewsletter({ status: 'scheduled', published_at: IN_A_YEAR });
      const draft = await existing('posts');
      const other = fixtureManager.get('newsletters', 1);

      for (const target of [scheduled, draft]) {
        const edited = await edit(['post:edit'], target, {
          title: 'Retitled by an app',
          newsletter_id: other.id,
          email_recipient_filter: 'status:free',
        });
        assert.equal(edited.status, 200);
      }

      assert.equal((await stored(scheduled.id)).get('newsletter_id'), newsletter().id);
      assert.equal((await stored(scheduled.id)).get('email_recipient_filter'), 'all');
      assert.equal((await stored(draft.id)).get('newsletter_id'), null);
      assert.equal((await stored(draft.id)).get('email_recipient_filter'), 'all');
    });

    it('is refused an app that makes a post email-only without post:send_newsletter', async function () {
      const refused = await edit(publishing, await existing('posts'), { email_only: true });
      assert.equal(refused.status, 403);
      assert.deepEqual(refused.refusal, lacks('post:send_newsletter'));

      const created = await answer(
        agent.post('posts/').body({ posts: [{ title: 'Email only', email_only: true }] }),
        ['post:add'],
      );
      assert.equal(created.status, 403);
      assert.deepEqual(created.refusal, lacks('post:send_newsletter'));
    });

    it('stays as it is on a scheduled post for an app without post:set_status', async function () {
      const target = await withNewsletter({ status: 'scheduled', published_at: IN_A_YEAR });
      const emailing = ['post:edit', 'post:send_newsletter'];

      const refused = await edit(emailing, target, { email_only: true });
      assert.equal(refused.status, 403);
      assert.deepEqual(refused.refusal, lacks('post:set_status'));
      assert.equal(await emailOnly(target.id), false);

      const changed = await edit([...emailing, 'post:set_status'], target, { email_only: true });
      assert.equal(changed.status, 200, JSON.stringify(changed.body));
      assert.equal(await emailOnly(target.id), true);
    });

    it('goes out for an app approved for post:send_newsletter too', async function () {
      mockManager.mockMailgun();
      const target = await existing('posts');

      const published = await edit(
        sending,
        target,
        { status: 'published' },
        `?newsletter=${newsletter().slug}`,
      );

      assert.equal(published.status, 200, JSON.stringify(published.body));
      const [email] = await emailsOf(target.id);
      assert.equal((await waitForEmailStatus(email.id)).get('status'), 'submitted');
    });

    it('is not sent again by publishing the post again, which needs post:set_status alone', async function () {
      mockManager.mockMailgun();
      const sent = await edit(
        sending,
        await existing('posts'),
        { status: 'published' },
        `?newsletter=${newsletter().slug}`,
      );
      let current = sent.body.posts[0];
      const { id } = current;
      const [email] = await emailsOf(id);
      await waitForEmailStatus(email.id);

      for (const status of ['draft', 'published']) {
        const edited = await edit(publishing, current, { status });
        assert.equal(edited.status, 200, JSON.stringify(edited.body));
        current = edited.body.posts[0];
      }
      assert.equal((await emailsOf(id)).length, 1);

      // An email that is waiting or failed would go out with the post
      for (const status of ['pending', 'failed']) {
        current = (await edit(publishing, current, { status: 'draft' })).body.posts[0];
        await knex()('emails').where({ id: email.id }).update({ status });

        const refused = await edit(publishing, current, { status: 'published' });
        assert.equal(refused.status, 403, status);
        assert.deepEqual(refused.refusal, lacks('post:send_newsletter'));
      }
    });

    it('stays email-only for an app that sends the post back as it is', async function () {
      const target = await existing('posts', { posts_meta: { email_only: true } });

      const sentBack = await edit(['post:edit'], target, { email_only: true, title: 'Retitled' });
      assert.equal(sentBack.status, 200, JSON.stringify(sentBack.body));

      const refused = await edit(publishing, sentBack.body.posts[0], { email_only: false });
      assert.equal(refused.status, 403);
      assert.deepEqual(refused.refusal, lacks('post:send_newsletter'));
    });
  });
});
