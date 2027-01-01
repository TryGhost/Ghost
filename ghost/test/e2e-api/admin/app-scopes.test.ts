import assert from 'node:assert/strict';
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

// Apps get tokens from Better Auth's OAuth provider, so they work only under its engine
const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & { [key: string]: any };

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

// The gate's unit tests cover each of its outcomes. These tests show the gate is mounted in the
// real Admin API, ahead of Better Auth's routes and the rate limiters.
describe.skipIf(!isBetterAuth)('An app’s token on a route not listed for apps', function () {
  let agent: Agent;
  let token: string;

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users', 'posts');
    ({ token } = await appToken([...APP_PERMISSION_KEYS]));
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
  });

  // One route of each kind: no app scope covers the route, the route is deliberately left off
  // the list, Ghost doesn't route the path, and Better Auth serves the route
  for (const [method, routePath] of [
    ['get', 'members/'],
    ['delete', 'db/'],
    ['put', `emails/${new ObjectId().toHexString()}/retry/`],
    ['post', `posts/${new ObjectId().toHexString()}/copy/`],
    ['get', 'no-such-route/'],
    ['get', 'auth/get-session'],
  ] as const) {
    it(`is refused ${method.toUpperCase()} /${routePath.replace(/[0-9a-f]{24}/, ':id')} as APP_NOT_ALLOWED`, async function () {
      assertNotAllowed(
        await agent[method](routePath).header('Authorization', `Bearer ${token}`),
        `${method.toUpperCase()} /${routePath}`,
      );
    });
  }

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
