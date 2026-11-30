import assert from 'node:assert/strict';
import sinon from 'sinon';
import { generateTestAppKeys } from '../../utils/app-identity';
import { insertTestInstallation } from '../../utils/app-installations';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';
import { SESSION_COOKIE_NAME } from '../../../core/server/auth/better-auth/create-auth';

const models = require('../../../core/server/models');
const statsService = require('../../../core/server/services/stats').default;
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
  // One post's stats and feedback
  'post:read + post:read_stats': [
    { method: 'get', path: 'stats/posts/:id/stats/' },
    { method: 'get', path: 'feedback/:id/' },
  ],
  // The counts for a batch of posts
  'post:browse + post:read_stats': [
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
  const auth = () => require('../../../core/server/auth');

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users', 'posts');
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
    const setCookies: string[] = await auth().staffSessions.createVerifiedSession(userId);
    const cookie = setCookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
    assert.ok(cookie);
    const value = cookie.split(';')[0].slice(SESSION_COOKIE_NAME.length + 1);
    const token = decodeURIComponent(value).split('.')[0];
    const session = await knex()('user_sessions').where({ token }).first();
    assert.ok(session);
    await auth().appTokens.reconcileClient({ id: installationId, active: true, scopes });
    const issued = await auth().appTokens.issue({
      installationId,
      userId,
      sessionId: session.id,
      scopes,
    });
    assert.ok('accessToken' in issued, `refused: ${JSON.stringify(issued)}`);
    return `Bearer ${issued.accessToken}`;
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

  it('lets an app approved for post:read and post:read_stats reach one post’s stats, without listing posts', async function () {
    await reach(
      ['post:read', 'post:read + post:read_stats'],
      await appToken(['post:read', 'post:read_stats']),
    );
  });

  it('lets an app approved for post:browse and post:read_stats reach the counts for a batch of posts', async function () {
    await reach(
      ['post:browse', 'post:browse + post:read_stats'],
      await appToken(['post:browse', 'post:read_stats']),
    );
  });

  it('refuses an app approved for post:read_stats alone everything', async function () {
    await reach([], await appToken(['post:read_stats']));
  });

  it('gives one post’s stats only for a post the app can read', async function () {
    const header = await appToken(['post:read', 'post:read_stats']);
    const missing = '5ddc9141c35e7700383b2937';
    for (const path of [`stats/posts/${missing}/stats/`, `feedback/${missing}/`]) {
      await agent.get(path).header('Authorization', header).expectStatus(404);
    }
  });

  it('counts a batch only for the posts the app can list', async function () {
    const header = await appToken(['post:browse', 'post:read_stats']);
    const post = await knex()('posts').where({ id: postId }).first('id', 'uuid');
    const memberCounts = sinon.spy(statsService.service.api, 'getPostsMemberCounts');
    const visitorCounts = sinon.spy(statsService.service.api, 'getPostsVisitorCounts');

    await agent
      .post('stats/posts-member-counts/')
      .header('Authorization', header)
      .body({ postIds: ['5ddc9141c35e7700383b2937', post.id, "x']"] })
      .expectStatus(200);
    await agent
      .post('stats/posts-visitor-counts/')
      .header('Authorization', header)
      .body({ postUuids: ['8e3d6a0a-4b1f-4a52-9a77-1d9e0b0d0c0e', post.uuid] })
      .expectStatus(200);

    sinon.assert.calledOnceWithExactly(memberCounts, [post.id]);
    sinon.assert.calledOnceWithExactly(visitorCounts, [post.uuid]);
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
