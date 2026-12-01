import assert from 'node:assert/strict';
import path from 'node:path';
import { APP_PERMISSION_KEYS } from '@tryghost/app-contracts';
import ObjectId from 'bson-objectid';
import { generateTestAppKeys } from '../../utils/app-identity';
import { insertTestInstallation, issueTestAppToken } from '../../utils/app-installations';
import {
  agentProvider,
  fixtureManager,
  mockManager,
  resetRateLimits,
} from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');
const { ROUTES: BETTER_AUTH_ROUTES } = require('../../../core/server/auth/better-auth/routes');

// Apps get tokens from Better Auth's OAuth provider, so they work only under its engine
const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

const fixture = (...parts: string[]) => path.join(__dirname, '../../utils/fixtures', ...parts);

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & { [key: string]: any };

interface UnlistedRoute {
  method: 'get' | 'post' | 'put' | 'delete';
  path: string;
  body?: unknown;
  /** An upload's field name and file, for a route that reads one before it checks permissions */
  attach?: [field: string, file: string];
}

/**
 * Admin API routes that aren't listed for apps, by what they do. Ghost refuses an app's request
 * to each of them, whatever the app's scopes.
 */
function unlistedRoutes(ids: {
  owner: string;
  member: string;
  installation: string;
  post: string;
  page: string;
}): Record<string, UnlistedRoute[]> {
  const id = new ObjectId().toHexString();
  return {
    'sign-in, password reset and setup': [
      { method: 'post', path: 'session/', body: { username: 'owner@example.com', password: 'x' } },
      { method: 'put', path: 'session/verify/', body: { token: '000000' } },
      { method: 'post', path: 'session/verify/' },
      {
        method: 'post',
        path: 'authentication/password_reset/',
        body: { password_reset: [{ email: 'owner@example.com' }] },
      },
      { method: 'put', path: 'authentication/password_reset/', body: {} },
      { method: 'get', path: 'authentication/setup/' },
      { method: 'post', path: 'authentication/setup/', body: {} },
      { method: 'post', path: 'authentication/invitation/', body: {} },
    ],
    'copies and bulk edits of posts and pages': [
      { method: 'post', path: `posts/${ids.post}/copy/` },
      { method: 'post', path: `pages/${ids.page}/copy/` },
      {
        method: 'put',
        path: 'posts/bulk/?filter=status:published',
        body: { bulk: { action: 'feature', meta: {} } },
      },
      {
        method: 'put',
        path: 'pages/bulk/?filter=status:published',
        body: { bulk: { action: 'feature', meta: {} } },
      },
    ],
    'paths Ghost doesn’t route': [
      { method: 'get', path: 'no-such-route/' },
      { method: 'post', path: 'no-such-route/', body: {} },
      // A posts route whose id isn't an object id
      { method: 'get', path: 'posts/NOT-AN-ID/' },
    ],
    'staff tokens': [
      { method: 'get', path: `users/${ids.owner}/token/` },
      { method: 'put', path: `users/${ids.owner}/token/` },
    ],
    'integrations and their API keys': [
      { method: 'get', path: 'integrations/' },
      { method: 'get', path: `integrations/${id}/` },
      { method: 'post', path: 'integrations/', body: { integrations: [{ name: 'From an app' }] } },
      { method: 'put', path: `integrations/${id}/`, body: { integrations: [{ name: 'Renamed' }] } },
      {
        method: 'post',
        path: `integrations/${id}/api_key/${id}/refresh/`,
        body: { integrations: [{ id }] },
      },
      { method: 'delete', path: `integrations/${id}/` },
    ],
    'member sign-in URLs': [{ method: 'get', path: `members/${ids.member}/signin_urls/` }],
    identities: [{ method: 'get', path: 'identities/' }],
    'the Tinybird and Featurebase tokens': [
      { method: 'get', path: 'tinybird/token/' },
      { method: 'get', path: 'featurebase/token/' },
    ],
    'app sessions, tokens and installs': [
      { method: 'post', path: `apps/installations/${ids.installation}/sessions/` },
      {
        method: 'post',
        path: `apps/installations/${ids.installation}/tokens/`,
        body: { app_tokens: [{ revision: 0 }] },
      },
      {
        method: 'post',
        path: 'apps/installations/preview/',
        body: { app_installation_previews: [{ manifest_url: 'https://app.example.com/a.json' }] },
      },
      {
        method: 'post',
        path: 'apps/installations/',
        body: {
          app_installations: [{ manifest_url: 'https://app.example.com/a.json', digest: 'x' }],
        },
      },
      {
        method: 'put',
        path: `apps/installations/${ids.installation}/`,
        body: {
          app_installations: [
            { manifest_url: 'https://app.example.com/a.json', digest: 'x', revision: 0 },
          ],
        },
      },
      { method: 'get', path: 'apps/installations/' },
      { method: 'delete', path: `apps/installations/${ids.installation}/` },
    ],
    'staff invites': [
      { method: 'get', path: 'invites/' },
      {
        method: 'post',
        path: 'invites/',
        body: { invites: [{ email: 'invited-by-app@example.com', role_id: id }] },
      },
      { method: 'delete', path: `invites/${id}/` },
    ],
    'role changes': [
      { method: 'get', path: 'roles/' },
      {
        method: 'put',
        path: `users/${ids.owner}/`,
        body: { users: [{ roles: [{ name: 'Contributor' }] }] },
      },
      {
        method: 'put',
        path: 'users/owner/',
        body: { owner: [{ id }] },
      },
      {
        method: 'put',
        path: 'users/password/',
        body: {
          password: [
            {
              user_id: ids.owner,
              oldPassword: 'Sl1m3rson99',
              newPassword: 'Sl1m3rson99-changed!',
              ne2Password: 'Sl1m3rson99-changed!',
            },
          ],
        },
      },
    ],
    webhooks: [
      {
        method: 'post',
        path: 'webhooks/',
        body: {
          webhooks: [
            {
              event: 'post.published',
              target_url: 'https://app.example.com/hook',
              integration_id: id,
            },
          ],
        },
      },
      { method: 'put', path: `webhooks/${id}/`, body: { webhooks: [{ name: 'Renamed' }] } },
      { method: 'delete', path: `webhooks/${id}/` },
    ],
    themes: [
      { method: 'get', path: 'themes/' },
      { method: 'get', path: 'themes/casper/download/' },
      { method: 'post', path: 'themes/upload/', attach: ['file', fixture('themes', 'casper.zip')] },
      { method: 'post', path: 'themes/install/?source=github&ref=TryGhost/Casper' },
      { method: 'put', path: 'themes/casper/activate/' },
      { method: 'delete', path: 'themes/casper/' },
    ],
    'the routes file': [
      { method: 'get', path: 'settings/routes/yaml/' },
      {
        method: 'post',
        path: 'settings/routes/yaml/',
        attach: ['routes', fixture('settings', 'newroutes.yaml')],
      },
    ],
    redirects: [
      { method: 'get', path: 'redirects/download/' },
      {
        method: 'post',
        path: 'redirects/upload/',
        attach: ['redirects', fixture('data', 'redirects.json')],
      },
    ],
    'bulk delete of posts and pages': [
      { method: 'delete', path: 'posts/?filter=status:[draft,published,scheduled,sent]' },
      { method: 'delete', path: 'pages/?filter=status:[draft,published,scheduled,sent]' },
    ],
    'post exports and site-wide stats': [
      { method: 'get', path: 'posts/export/' },
      { method: 'get', path: 'stats/top-content/' },
      { method: 'get', path: 'stats/top-posts-views/?date_from=2026-01-01&date_to=2026-01-02' },
      { method: 'get', path: 'stats/newsletter-stats/' },
      { method: 'get', path: 'stats/newsletter-basic-stats/' },
      { method: 'get', path: 'stats/newsletter-click-stats/' },
      { method: 'get', path: 'stats/subscriber-count/' },
    ],
    'settings, members and the database': [
      { method: 'get', path: 'settings/' },
      { method: 'put', path: 'settings/', body: { settings: [{ key: 'title', value: 'Taken' }] } },
      { method: 'get', path: 'members/' },
      { method: 'get', path: 'db/' },
      { method: 'delete', path: 'db/' },
    ],
  };
}

const knex = () => models.Base.knex;
const owner = () => fixtureManager.get('users', 0);

/** An app token for an app approved for `scopes`, acting for the Owner */
async function appToken(scopes: string[]) {
  const keys = await generateTestAppKeys();
  const installation = await insertTestInstallation(knex(), { scopes, keys });
  const { token } = await issueTestAppToken(knex(), {
    installationId: installation,
    userId: owner().id,
    clientScopes: scopes,
  });
  return { installation, token };
}

async function removeApps() {
  await knex()('oauth_access_tokens').del();
  await knex()('oauth_clients').del();
  await knex()('app_installation_manifests').del();
  await knex()('app_installations').del();
  await knex()('user_sessions').del();
}

function assertNotAllowed(response: { statusCode: number; body: any }, what: string) {
  assert.equal(
    response.statusCode,
    403,
    `${what} answered ${response.statusCode}: ${JSON.stringify(response.body)}`,
  );
  assert.equal(response.body.errors?.[0]?.code, 'APP_NOT_ALLOWED', what);
  assert.equal(
    response.body.errors?.[0]?.message,
    'Apps are not allowed to access this endpoint',
    what,
  );
}

describe.skipIf(!isBetterAuth)('An app’s token on a route not listed for apps', function () {
  let agent: Agent;
  let token: string;
  let routes: Record<string, UnlistedRoute[]>;

  /** What an app could have changed, were one of these routes to let it through */
  const state = async () => ({
    integrations: await knex()('integrations').select('id', 'name').orderBy('id'),
    apiKeys: await knex()('api_keys').select('id', 'secret').orderBy('id'),
    webhooks: await knex()('webhooks').select('id').orderBy('id'),
    invites: await knex()('invites').select('id').orderBy('id'),
    roles: await knex()('roles_users').select('role_id', 'user_id').orderBy('user_id'),
    users: await knex()('users').select('id', 'email', 'password', 'status').orderBy('id'),
    posts: await knex()('posts').select('id', 'featured', 'status', 'updated_at').orderBy('id'),
    installations: await knex()('app_installations').select('id', 'status').orderBy('id'),
    settings: await knex()('settings').select('key', 'value').orderBy('key'),
    sessions: await knex()('user_sessions').select('id').orderBy('id'),
    tokens: await knex()('tokens').select('id').orderBy('id'),
    rateLimits: await knex()('rate_limits').select('key', 'points').orderBy('key'),
  });

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users', 'posts', 'members', 'integrations', 'api_keys', 'webhooks');
    let installation: string;
    ({ installation, token } = await appToken([...APP_PERMISSION_KEYS]));
    const post = await knex()('posts').where({ type: 'post' }).first('id');
    const page = await knex()('posts').where({ type: 'page' }).first('id');
    routes = unlistedRoutes({
      owner: owner().id,
      member: fixtureManager.get('members', 0).id,
      installation,
      post: post.id,
      page: page.id,
    });
    agent.clearCookies();
  });

  beforeEach(async function () {
    await resetRateLimits();
    mockManager.mockMail();
  });

  afterEach(function () {
    mockManager.restore();
  });

  afterAll(async function () {
    await removeApps();
    await resetRateLimits();
  });

  it('can call a listed route, so the refusals below aren’t its token’s', async function () {
    await agent.get('posts/').header('Authorization', `Bearer ${token}`).expectStatus(200);
    await agent.get('tags/').header('Authorization', `Bearer ${token}`).expectStatus(200);
  });

  // Named here so a group can't be dropped from the list above unnoticed
  for (const group of [
    'sign-in, password reset and setup',
    'copies and bulk edits of posts and pages',
    'paths Ghost doesn’t route',
    'staff tokens',
    'integrations and their API keys',
    'member sign-in URLs',
    'identities',
    'the Tinybird and Featurebase tokens',
    'app sessions, tokens and installs',
    'staff invites',
    'role changes',
    'webhooks',
    'themes',
    'the routes file',
    'redirects',
    'bulk delete of posts and pages',
    'post exports and site-wide stats',
    'settings, members and the database',
  ]) {
    it(`is refused ${group} as APP_NOT_ALLOWED, and changes nothing`, async function () {
      const before = await state();

      assert.ok(routes[group]?.length, `no routes listed for ${group}`);
      for (const route of routes[group]) {
        let request = agent[route.method](route.path).header('Authorization', `Bearer ${token}`);
        if (route.body) {
          request = request.body(route.body);
        }
        if (route.attach) {
          request = request.attach(...route.attach);
        }
        assertNotAllowed(await request, `${route.method.toUpperCase()} ${route.path}`);
      }

      assert.deepEqual(await state(), before);
      mockManager.assert.sentEmailCount(0);
    });
  }

  it('is refused Better Auth’s routes under /auth/ as APP_NOT_ALLOWED, and changes nothing', async function () {
    const before = await state();

    for (const routePath of [...Object.values(BETTER_AUTH_ROUTES), '/get-session', '/no-such']) {
      for (const method of ['get', 'post'] as const) {
        let request = agent[method](`auth${routePath}`).header('Authorization', `Bearer ${token}`);
        if (method === 'post') {
          request = request.body({ email: owner().email, password: 'not-the-password' });
        }
        assertNotAllowed(await request, `${method.toUpperCase()} /auth${routePath}`);
      }
    }

    assert.deepEqual(await state(), before);
    mockManager.assert.sentEmailCount(0);
  });

  // More wrong passwords than the limiter allows one address, more reset emails, and more test
  // emails than the site may send in an hour
  it('doesn’t count against the publisher’s sign-in, password reset or test email limits', async function () {
    const wrong = { username: owner().email, password: 'not-the-password' };
    const postId = new ObjectId().toHexString();

    for (let attempt = 0; attempt < 12; attempt += 1) {
      assertNotAllowed(
        await agent.post('session/').header('Authorization', `Bearer ${token}`).body(wrong),
        'POST /session/',
      );
      assertNotAllowed(
        await agent
          .post('authentication/password_reset/')
          .header('Authorization', `Bearer ${token}`)
          .body({ password_reset: [{ email: owner().email }] }),
        'POST /authentication/password_reset/',
      );
      assertNotAllowed(
        await agent
          .post(`email_previews/posts/${postId}/`)
          .header('Authorization', `Bearer ${token}`)
          .body({ emails: [owner().email] }),
        'POST /email_previews/posts/:id/',
      );
      assertNotAllowed(
        await agent
          .post('auth/sign-in/email')
          .header('Authorization', `Bearer ${token}`)
          .body({ email: owner().email, password: 'not-the-password' }),
        'POST /auth/sign-in/email',
      );
    }
    assert.deepEqual(await knex()('rate_limits').select('key'), []);
    mockManager.assert.sentEmailCount(0);

    // The publisher's own wrong password is still answered as one, not as too many attempts
    const signIn = await agent.post('session/').body(wrong);
    assert.notEqual(signIn.statusCode, 429, JSON.stringify(signIn.body));
    assert.notEqual(signIn.statusCode, 403, JSON.stringify(signIn.body));
    await resetRateLimits();

    // The same request without an app's token is counted before it's authenticated, so the
    // count above would have caught an app's request
    await agent.post(`email_previews/posts/${postId}/`).body({ emails: [owner().email] });
    assert.equal((await knex()('rate_limits').select('key')).length, 1);
  });
});

describe.skipIf(!isBetterAuth)('An invalid app token', function () {
  let agent: Agent;

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users');
    agent.clearCookies();
  });

  it('is refused as APP_NOT_ALLOWED on a route not listed for apps', async function () {
    for (const authorization of ['Bearer ghost_app_made_up', 'bearer  GHOST_APP_x y']) {
      assertNotAllowed(
        await agent.post('session/').header('Authorization', authorization).body({}),
        `POST /session/ with ${authorization}`,
      );
      assertNotAllowed(
        await agent.get('authentication/setup/').header('Authorization', authorization),
        `GET /authentication/setup/ with ${authorization}`,
      );
    }
  });

  it('is answered with 401 APP_TOKEN_INVALID on a listed route', async function () {
    for (const authorization of ['Bearer ghost_app_made_up', 'bearer  GHOST_APP_x y']) {
      const response = await agent.get('posts/').header('Authorization', authorization);
      assert.equal(response.statusCode, 401, authorization);
      assert.equal(response.body.errors[0].code, 'APP_TOKEN_INVALID', authorization);
    }
  });
});

describe.skipIf(!isBetterAuth)('An app without the scope a route is listed under', function () {
  let agent: Agent;
  let token: string;

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users');
    ({ token } = await appToken(['post:browse']));
    agent.clearCookies();
  });

  afterAll(removeApps);

  it('is refused as APP_SCOPE_REQUIRED, naming the scope', async function () {
    const response = await agent.get('tags/').header('Authorization', `Bearer ${token}`);

    assert.equal(response.statusCode, 403, JSON.stringify(response.body));
    assert.equal(response.body.errors[0].code, 'APP_SCOPE_REQUIRED');
    assert.equal(
      response.body.errors[0].message,
      'This app was not approved for the tag:browse scope',
    );
  });
});

describe.skipIf(!isBetterAuth)('GET /site, which any app can call', function () {
  let agent: Agent;
  let token: string;

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users');
    ({ token } = await appToken([]));
    agent.clearCookies();
  });

  afterAll(removeApps);

  it('answers an app approved for no scopes', async function () {
    await agent.get('site/').header('Authorization', `Bearer ${token}`).expectStatus(200);
  });

  it('answers an invalid app token with 401 APP_TOKEN_INVALID', async function () {
    const response = await agent.get('site/').header('Authorization', 'Bearer ghost_app_made_up');
    assert.equal(response.statusCode, 401);
    assert.equal(response.body.errors[0].code, 'APP_TOKEN_INVALID');
  });

  it('answers a request without a token', async function () {
    await agent.get('site/').expectStatus(200);
  });
});
