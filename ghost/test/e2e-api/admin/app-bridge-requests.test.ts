import assert from 'node:assert/strict';
import type { AppPermissionKey } from '@tryghost/app-contracts';
import { generateTestAppKeys, type TestAppKeys } from '../../utils/app-identity';
import { insertTestInstallation, issueTestAppToken } from '../../utils/app-installations';
import { appRequests } from '../../utils/app-requests';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');

// Apps get tokens from Better Auth's OAuth provider, so they work only under its engine
const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Post = Record<string, unknown> & { authors?: Array<Record<string, unknown>> };

// The fields of each relation that Ghost returns with a post whatever scopes the app has
const IDENTIFYING = ['id', 'name', 'slug'];
const ALWAYS_RETURNED: Record<string, string[]> = {
  tags: IDENTIFYING,
  primary_tag: IDENTIFYING,
  authors: IDENTIFYING,
  primary_author: IDENTIFYING,
  tiers: IDENTIFYING,
  newsletter: IDENTIFYING,
  email: ['id', 'post_id', 'status'],
};

/**
 * Returns the fields of a post or page that the app scopes in these tests don't cover: its stats,
 * and any relation field that isn't in `ALWAYS_RETURNED`.
 */
function uncovered(post: Post): string[] {
  const found = ['count', 'sentiment'].filter((key) => key in post);
  for (const [relation, allowed] of Object.entries(ALWAYS_RETURNED)) {
    for (const related of [post[relation] ?? []].flat() as Array<Record<string, unknown>>) {
      found.push(
        ...Object.keys(related)
          .filter((key) => !allowed.includes(key))
          .map((key) => `${relation}.${key}`),
      );
    }
  }
  return found;
}

/**
 * The bridge's checks in server-gaps.ts refuse or rewrite an app's request where Ghost's server
 * doesn't check it yet. A check that understands a request differently from the server lets
 * something through. Each test sends requests through the bridge's check and on to the Admin API
 * with an app's token, and fails when an answer holds something the app has no scope for.
 */
describe.skipIf(!isBetterAuth)('What an app gets through Admin’s bridge', function () {
  type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & { [key: string]: any };
  let agent: Agent;
  let keys: TestAppKeys;
  const knex = () => models.Base.knex;
  const owner = () => fixtureManager.get('users', 0);

  /** Sends requests as Admin does for an app approved for `scopes`, acting for the Owner. */
  async function appWith(scopes: AppPermissionKey[]) {
    const installationId = await insertTestInstallation(knex(), { scopes, keys });
    const { token } = await issueTestAppToken(knex(), {
      installationId,
      userId: owner().id,
      clientScopes: scopes,
    });
    const { bridged } = appRequests(agent, token, scopes);
    return (method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown) =>
      bridged({ method, path, body });
  }

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users', 'posts', 'newsletters');
    keys = await generateTestAppKeys();
    agent.clearCookies();
  });

  afterEach(async function () {
    await knex()('oauth_access_tokens').del();
    await knex()('oauth_clients').del();
    await knex()('app_installation_manifests').del();
    await knex()('app_installations').del();
    await knex()('user_sessions').del();
  });

  // Ghost ignores `fields` on a write, so the answer holds every include the request names. The
  // app reads posts too, as a write answers an app that doesn't with little more than an id.
  it('answers a write with nothing the app has no scope for, whatever fields it asks for', async function () {
    const send = await appWith(['post:read', 'post:add', 'post:edit']);

    for (const resource of ['posts', 'pages'] as const) {
      for (const query of ['', '?fields=id', '?fields=id,title&formats=lexical']) {
        const made = await send('POST', `/${resource}/${query}`, {
          [resource]: [{ title: 'From an app' }],
        });
        assert.ok('status' in made && made.status === 201, `POST /${resource}/${query}`);
        assert.deepEqual(uncovered(made.body[resource][0]), [], `POST /${resource}/${query}`);

        const { id, updated_at: updatedAt } = made.body[resource][0];
        const edited = await send('PUT', `/${resource}/${id}/${query}`, {
          [resource]: [{ updated_at: updatedAt }],
        });
        assert.ok('status' in edited && edited.status === 200, `PUT /${resource}/:id/${query}`);
        assert.deepEqual(uncovered(edited.body[resource][0]), [], `PUT /${resource}/:id/${query}`);
      }
    }
  });

  it('sends on a write that names a newsletter, for Ghost to refuse an app without the scope', async function () {
    const send = await appWith(['post:add', 'post:edit', 'post:set_status']);
    const made = await send('POST', '/posts/', { posts: [{ title: 'From an app' }] });
    assert.ok('status' in made && made.status === 201);
    const { id, updated_at: updatedAt } = made.body.posts[0];

    const refused = await send(
      'PUT',
      `/posts/${id}/?newsletter=${fixtureManager.get('newsletters', 0).slug}`,
      { posts: [{ updated_at: updatedAt, status: 'published' }] },
    );

    assert.ok('status' in refused && refused.status === 403);
    assert.equal(refused.body.errors[0].code, 'APP_SCOPE_REQUIRED');
  });

  // The bridge names the includes on every post and page request that names none, a read with
  // `fields` included, so Ghost's default includes never apply.
  it("answers a read with the fields it asks for and the post's relations, and nothing else", async function () {
    const send = await appWith(['post:browse', 'post:read']);
    const postId = fixtureManager.get('posts', 0).id;

    for (const path of ['/posts/', `/posts/${postId}/`, '/pages/']) {
      const resource = path.startsWith('/posts') ? 'posts' : 'pages';
      for (const fields of ['id,title', 'id', 'title,slug']) {
        const answered = await send('GET', `${path}?fields=${fields}`);
        const label = `GET ${path}?fields=${fields}`;
        assert.ok(
          'status' in answered && answered.status === 200,
          `${label}: ${JSON.stringify(answered).slice(0, 600)}`,
        );
        const asked = fields.split(',');
        for (const post of answered.body[resource] as Post[]) {
          assert.deepEqual(uncovered(post), [], label);
          // The fields asked for, the id Ghost adds to a read of one post, and the post's
          // relations
          const unasked = Object.keys(post).filter(
            (key) => !asked.includes(key) && !Object.hasOwn(ALWAYS_RETURNED, key) && key !== 'id',
          );
          assert.ok('authors' in post, label);
          assert.deepEqual(unasked, [], label);
        }
      }
    }
  });
});
