import assert from 'node:assert/strict';
import sinon from 'sinon';
import { generateTestAppKeys } from '../../utils/app-identity';
import { insertTestInstallation, issueTestAppToken } from '../../utils/app-installations';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');

// Apps get tokens from Better Auth's OAuth provider, so they work only under its engine
const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & {
  [method: string]: any;
};

/**
 * The routes that check `post:browse`, `post:read` or `post:destroy`, grouped by the keys a
 * scoped principal needs for them: the route's permission, and the finer scope it names, if any.
 * The site-wide stats need `stat:browse`, a permission no app scope names.
 */
const ROUTES = {
  'post:browse': [
    { method: 'get', path: 'posts/' },
    { method: 'get', path: 'pages/' },
    { method: 'get', path: 'search-index/posts/' },
    { method: 'get', path: 'search-index/pages/' },
  ],
  'post:read': [{ method: 'get', path: 'posts/:id/' }],
  // One post's stats and feedback, and the counts for a batch of posts
  'post:read + post:read_stats': [
    { method: 'get', path: 'stats/posts/:id/stats/' },
    { method: 'get', path: 'feedback/:id/' },
    { method: 'post', path: 'stats/posts-visitor-counts/', body: { postUuids: [] } },
    { method: 'post', path: 'stats/posts-member-counts/', body: { postIds: [] } },
  ],
  'stat:browse': [
    { method: 'get', path: 'stats/top-posts-views/?date_from=2026-01-01&date_to=2026-01-02' },
    { method: 'get', path: 'stats/top-content/' },
    { method: 'get', path: 'stats/newsletter-stats/' },
    { method: 'get', path: 'stats/newsletter-basic-stats/' },
    { method: 'get', path: 'stats/newsletter-click-stats/' },
    { method: 'get', path: 'stats/subscriber-count/' },
  ],
  'post:browse + post:export': [{ method: 'get', path: 'posts/export/' }],
  // The filter matches nothing, so an allowed delete removes nothing
  'post:destroy + post:bulk_destroy': [
    { method: 'delete', path: "posts/?filter=slug:'no-such-post'" },
    { method: 'delete', path: "pages/?filter=slug:'no-such-page'" },
  ],
} as const;

type Key = keyof typeof ROUTES;

const ALL = Object.keys(ROUTES) as Key[];

// An app acting for the Owner is limited by its scopes alone, so it shows what each allows.
describe.skipIf(!isBetterAuth)('Finer scopes, for an app acting for the Owner', function () {
  let agent: Agent;
  let postId: string;
  const knex = () => models.Base.knex;

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users', 'posts', 'members', 'feedback');
    postId = fixtureManager.get('posts', 0).id;
  });

  beforeEach(function () {
    agent.clearCookies();
  });

  afterEach(function () {
    sinon.restore();
  });

  afterAll(async function () {
    await knex()('oauth_access_tokens').del();
    await knex()('oauth_clients').del();
    await knex()('app_installation_manifests').del();
    await knex()('app_installations').del();
    await knex()('user_sessions').del();
  });

  async function appToken(scopes: string[]) {
    const keys = await generateTestAppKeys();
    const installationId = await insertTestInstallation(knex(), { scopes, keys });
    const userId = fixtureManager.get('users', 0).id;
    const { token } = await issueTestAppToken(knex(), {
      installationId,
      userId,
      clientScopes: scopes,
    });
    return `Bearer ${token}`;
  }

  /** Which groups of routes the app reaches, against which it should. */
  async function reach(allowed: Key[], header: string) {
    const reached: Record<string, boolean> = {};
    const expected: Record<string, boolean> = {};
    for (const key of ALL) {
      for (const route of ROUTES[key]) {
        const path = route.path.replace(':id', postId);
        const request = agent[route.method](path).header('Authorization', header);
        const response = await ('body' in route ? request.body(route.body) : request);
        const name = `${key}: ${route.method.toUpperCase()} ${route.path}`;
        assert.ok(
          response.statusCode < 400 || response.statusCode === 403,
          `${name} answered ${response.statusCode}: ${JSON.stringify(response.body)}`,
        );
        reached[name] = response.statusCode !== 403;
        expected[name] = allowed.includes(key);
      }
    }
    assert.deepEqual(reached, expected);
  }

  it('refuses an app approved for post:browse alone every route a finer scope splits out', async function () {
    await reach(['post:browse'], await appToken(['post:browse']));
  });

  it('lets an app approved for post:read and post:read_stats reach how posts performed, without listing posts', async function () {
    await reach(
      ['post:read', 'post:read + post:read_stats'],
      await appToken(['post:read', 'post:read_stats']),
    );
  });

  it('leaves the members out of the feedback an app reads, which the Owner sees', async function () {
    const header = await appToken(['post:read', 'post:read_stats']);
    const { body: fromApp } = await agent
      .get(`feedback/${postId}/`)
      .header('Authorization', header)
      .expectStatus(200);
    assert.ok(fromApp.feedback.length > 0);
    for (const row of fromApp.feedback) {
      assert.equal(row.member, undefined);
    }

    await agent.loginAsOwner();
    const { body: fromOwner } = await agent.get(`feedback/${postId}/`).expectStatus(200);
    assert.equal(fromOwner.feedback.length, fromApp.feedback.length);
    for (const row of fromOwner.feedback) {
      assert.ok(row.member?.email, JSON.stringify(row));
    }
  });

  it('refuses an app approved for post:browse and post:read_stats how posts performed', async function () {
    await reach(['post:browse'], await appToken(['post:browse', 'post:read_stats']));
  });

  it('refuses an app approved for post:read_stats alone everything', async function () {
    await reach([], await appToken(['post:read_stats']));
  });

  it('answers 404 for the stats of a post that doesn’t exist', async function () {
    const header = await appToken(['post:read', 'post:read_stats']);
    const missing = '5ddc9141c35e7700383b2937';
    for (const path of [`stats/posts/${missing}/stats/`, `feedback/${missing}/`]) {
      await agent.get(path).header('Authorization', header).expectStatus(404);
    }
  });

  it('refuses an app as APP_SCOPE_REQUIRED naming the scope it lacks, or as APP_NOT_ALLOWED', async function () {
    const codeOf = async (header: string, path: string, body?: object) => {
      const request = agent[body ? 'post' : 'get'](path.replace(':id', postId));
      const response = await (body ? request.body(body) : request).header('Authorization', header);
      return [response.body.errors?.[0]?.code, response.body.errors?.[0]?.message];
    };
    const scope = (key: string) => [
      'APP_SCOPE_REQUIRED',
      `This app was not approved for the ${key} scope`,
    ];
    const browseOnly = await appToken(['post:browse']);
    assert.deepEqual(await codeOf(browseOnly, 'stats/posts/:id/stats/'), scope('post:read_stats'));
    const readOnly = await appToken(['post:read']);
    assert.deepEqual(await codeOf(readOnly, 'stats/posts/:id/stats/'), scope('post:read_stats'));
    const statsOnly = await appToken(['post:read_stats']);
    assert.deepEqual(await codeOf(statsOnly, 'stats/posts/:id/stats/'), scope('post:read'));
    // Listing posts doesn't stand in for reading them
    const browseAndStats = await appToken(['post:browse', 'post:read_stats']);
    // The API pipeline refuses this call. Ghost's error handler rewords the message of a refused
    // browse, so only the code names the refusal.
    assert.equal((await codeOf(browseAndStats, 'feedback/:id/'))[0], 'APP_SCOPE_REQUIRED');
    assert.deepEqual(
      await codeOf(browseAndStats, 'stats/posts-member-counts/', { postIds: [postId] }),
      scope('post:read'),
    );
    for (const path of ['posts/export/', 'stats/top-content/']) {
      assert.equal((await codeOf(browseOnly, path))[0], 'APP_NOT_ALLOWED', path);
    }
  });

  it('refuses an app approved for post:destroy a bulk delete, but not a delete', async function () {
    const header = await appToken(['post:destroy']);
    await reach([], header);

    const { id } = await models.Post.add(
      { title: 'Deleted by an app' },
      { context: { internal: true } },
    ).then((post: { toJSON(): { id: string } }) => post.toJSON());
    await agent.delete(`posts/${id}/`).header('Authorization', header).expectStatus(204);
  });
});
