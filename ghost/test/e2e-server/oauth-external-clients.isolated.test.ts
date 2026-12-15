// PROTOTYPE (oauthExternalClients): the consent flow end to end, as the demo CLI drives it.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import sinon from 'sinon';
import request from 'supertest';
const {
  startGhost,
  fixtureManager,
  configUtils,
  resetRateLimits,
} = require('../utils/e2e-framework');
const db = require('../../core/server/data/db');
const jobsService = require('../../core/server/services/jobs-service');
const stripe = require('../../core/server/services/stripe');
const sentry = require('../../core/shared/sentry');
const DataGenerator = require('../utils/fixtures/data-generator');
// Required, not imported, so the transport reaches the copy Ghost loaded
const discovery = require('../../shared/better-auth/plugins/external-client-discovery');

const isSQLite = ['sqlite3', 'better-sqlite3'].includes(db.knex.client.config.client);

const users: { email: string; password: string; id: string }[] = DataGenerator.Content.users;
const [owner] = users;
const contributor = users.find((user) => user.email === 'contributor@ghost.org')!;

describe.skipIf(isSQLite)('OAuth external clients (prototype)', function () {
  const sandbox = sinon.createSandbox();
  const adminOrigin = 'http://localhost:2369';
  const host = new URL(adminOrigin).host;
  const redirectUri = 'http://127.0.0.1:54321/callback';
  let app: Parameters<typeof request>[0];

  class Browser {
    cookies = new Map<string, string>();

    async send(method: 'get' | 'post', path: string, body?: object, headers: object = {}) {
      const agent = request(app);
      let pending = (method === 'get' ? agent.get(path) : agent.post(path))
        .set('Host', host)
        .set('Origin', adminOrigin)
        .set('Cookie', [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '));
      for (const [name, value] of Object.entries(headers)) {
        pending = pending.set(name, value);
      }
      const response = await pending.send(body);
      for (const cookie of [response.headers['set-cookie'] ?? []].flat() as string[]) {
        const [pair] = cookie.split(';');
        this.cookies.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
      }
      return response;
    }

    signIn(user: { email: string; password: string }) {
      return this.send('post', '/ghost/api/admin/auth/sign-in/email', {
        email: user.email,
        password: user.password,
      });
    }
  }

  /** What the CLI holds: a PKCE pair and the authorize URL */
  function cliRequest(scope: string, clientId = 'ghost-cli') {
    const verifier = randomBytes(32).toString('base64url');
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope,
      state: 'xyz',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'consent',
    });
    return { verifier, path: `/ghost/api/admin/auth/oauth2/authorize?${query}` };
  }

  /** Authorize, then the consent screen's signed query from the redirect to Admin */
  async function toConsentScreen(browser: Browser, path: string) {
    const response = await browser.send('get', path);
    assert.equal(response.status, 302, JSON.stringify(response.body));
    const location = response.headers.location as string;
    assert.ok(location.includes('/ghost/#/oauth/consent?'), location);
    return location.split('#/oauth/consent?')[1];
  }

  async function exchange(code: string, verifier: string, clientId = 'ghost-cli') {
    return request(app)
      .post('/ghost/api/admin/auth/oauth2/token')
      .set('Host', host)
      .type('form')
      .send({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
      });
  }

  const asClient = (path: string, token: string) =>
    request(app).get(path).set('Host', host).set('Authorization', `Bearer ${token}`);

  beforeAll(async function () {
    configUtils.set('sentry:disabled', true);
    sandbox.stub(sentry, 'captureException');
    sandbox.stub(sentry, 'captureMessage');
    configUtils.set('auth:engine', 'better-auth');
    configUtils.set('labs:oauthExternalClients', true);
    configUtils.set('security:staffDeviceVerification', false);
    configUtils.set('url', `${adminOrigin}/`);

    app = await startGhost({ backend: true, frontend: false, server: false });
    await fixtureManager.init('users', 'posts');
  });

  beforeEach(async function () {
    configUtils.set('url', `${adminOrigin}/`);
    configUtils.set('labs:oauthExternalClients', true);
    await resetRateLimits();
  });

  afterAll(async function () {
    discovery.setClientMetadataFetchForTests(null);
    sandbox.restore();
    try {
      await jobsService.shutdown();
    } finally {
      await stripe.shutdown();
      await configUtils.restore();
    }
  });

  it('connects the demo CLI within the approved scopes and revokes it from Admin', async function () {
    const browser = new Browser();
    assert.equal((await browser.signIn(owner)).status, 200);
    const { verifier, path } = cliRequest('user:read post:browse tag:browse');

    const oauthQuery = await toConsentScreen(browser, path);
    const details = await browser.send(
      'get',
      '/ghost/api/admin/auth/external-clients/consent-details?client_id=ghost-cli&scope=user%3Aread+post%3Abrowse+tag%3Abrowse',
    );
    assert.equal(details.status, 200, JSON.stringify(details.body));
    assert.equal(details.body.client.name, 'Ghost CLI');
    assert.deepEqual(
      details.body.scopes.map((group: { title: string }) => group.title),
      ['Posts and pages', 'Tags', 'Staff'],
    );

    // The user approves all but tag:browse
    const consent = await browser.send('post', '/ghost/api/admin/auth/oauth2/consent', {
      accept: true,
      scope: 'user:read post:browse',
      oauth_query: oauthQuery,
    });
    assert.equal(consent.status, 200, JSON.stringify(consent.body));
    const callback = new URL(consent.body.url);
    assert.equal(`${callback.origin}${callback.pathname}`, redirectUri);
    assert.equal(callback.searchParams.get('state'), 'xyz');

    const token = await exchange(callback.searchParams.get('code')!, verifier);
    assert.equal(token.status, 200, JSON.stringify(token.body));
    assert.deepEqual(token.body.scope.split(' ').sort(), ['post:browse', 'user:read']);
    const accessToken: string = token.body.access_token;

    const posts = await asClient('/ghost/api/admin/posts/', accessToken);
    assert.equal(posts.status, 200, JSON.stringify(posts.body));
    // Apps' route gate has no "who am I" route, so external clients get none either
    const me = await asClient('/ghost/api/admin/users/me/', accessToken);
    assert.equal(me.body.errors?.[0]?.code, 'APP_NOT_ALLOWED');
    // Asked for, but not approved
    const tags = await asClient('/ghost/api/admin/tags/', accessToken);
    assert.equal(tags.status, 403);
    assert.equal(tags.body.errors[0].code, 'APP_SCOPE_REQUIRED');

    const connections = await browser.send(
      'get',
      '/ghost/api/admin/auth/external-clients/connections',
    );
    assert.equal(connections.body.connections.length, 1);
    assert.deepEqual(connections.body.connections[0].scopes.sort(), ['post:browse', 'user:read']);

    const revoked = await browser.send('post', '/ghost/api/admin/auth/external-clients/revoke', {
      client_id: 'ghost-cli',
    });
    assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
    assert.equal((await asClient('/ghost/api/admin/posts/', accessToken)).status, 401);
  });

  it('refuses: Cancel, a role that lacks a scope, a Ghost app client, and a stolen code', async function () {
    const browser = new Browser();
    assert.equal((await browser.signIn(contributor)).status, 200);

    // A Contributor can't grant tag:add
    const details = await browser.send(
      'get',
      '/ghost/api/admin/auth/external-clients/consent-details?client_id=ghost-cli&scope=tag%3Aadd+post%3Abrowse',
    );
    const scopes = details.body.scopes.flatMap(
      (group: { scopes: { scope: string; grantable: boolean }[] }) => group.scopes,
    );
    assert.deepEqual(
      Object.fromEntries(
        scopes.map((each: { scope: string; grantable: boolean }) => [each.scope, each.grantable]),
      ),
      { 'post:browse': true, 'tag:add': false },
    );

    // Cancel answers the client with access_denied
    const { verifier, path } = cliRequest('post:browse');
    const oauthQuery = await toConsentScreen(browser, path);
    const denied = await browser.send('post', '/ghost/api/admin/auth/oauth2/consent', {
      accept: false,
      oauth_query: oauthQuery,
    });
    const callback = new URL(denied.body.url);
    assert.equal(callback.searchParams.get('error'), 'access_denied');
    assert.equal(callback.searchParams.get('code'), null);

    // A tampered signed query is refused
    const tampered = await browser.send('post', '/ghost/api/admin/auth/oauth2/consent', {
      accept: true,
      oauth_query: oauthQuery.replace('post%3Abrowse', 'post%3Adestroy'),
    });
    assert.equal(tampered.status, 400);

    // Ghost Apps' clients never reach the authorization code flow
    const appClient = await browser.send(
      'get',
      cliRequest('post:browse', 'ghost-app-user-abc').path,
    );
    assert.equal(appClient.status, 302);
    assert.ok(!(appClient.headers.location as string).startsWith(redirectUri));

    // A code is bound to its PKCE verifier
    const { path: again } = cliRequest('post:browse');
    const query = await toConsentScreen(browser, again);
    const approved = await browser.send('post', '/ghost/api/admin/auth/oauth2/consent', {
      accept: true,
      oauth_query: query,
    });
    const code = new URL(approved.body.url).searchParams.get('code')!;
    const stolen = await exchange(code, verifier);
    assert.equal(stolen.status, 400);
    assert.equal(stolen.body.error, 'invalid_grant');
  });

  it('identifies a connector by its Client ID Metadata Document, with no registration', async function () {
    const clientId = 'https://connector.example.com/oauth/client.json';
    const documents: Record<string, object> = {
      [clientId]: {
        client_id: clientId,
        client_name: 'Example Connector',
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code'],
        response_types: ['code'],
        application_type: 'native',
      },
    };
    const fetched: string[] = [];
    discovery.setClientMetadataFetchForTests(async (input: RequestInfo | URL) => {
      const url = String(input);
      fetched.push(url);
      const document = documents[url];
      return document
        ? new Response(JSON.stringify(document), {
            headers: { 'content-type': 'application/json' },
          })
        : new Response('not found', { status: 404 });
    });

    // Dynamic registration is gone
    const register = await request(app)
      .post('/ghost/api/admin/auth/oauth2/register')
      .set('Host', host)
      .send({ client_name: 'Anyone', redirect_uris: [redirectUri] });
    assert.equal(register.status, 404);

    const browser = new Browser();
    assert.equal((await browser.signIn(owner)).status, 200);
    const { verifier, path } = cliRequest('post:browse', clientId);
    const oauthQuery = await toConsentScreen(browser, path);
    assert.ok(fetched.includes(clientId));

    const details = await browser.send(
      'get',
      `/ghost/api/admin/auth/external-clients/consent-details?${new URLSearchParams({
        client_id: clientId,
        scope: 'post:browse',
      })}`,
    );
    assert.equal(details.status, 200, JSON.stringify(details.body));
    assert.equal(details.body.client.name, 'Example Connector');
    assert.equal(details.body.client.source, 'metadata_document');
    assert.equal(details.body.client.metadata_host, 'connector.example.com');

    const consent = await browser.send('post', '/ghost/api/admin/auth/oauth2/consent', {
      accept: true,
      oauth_query: oauthQuery,
    });
    const code = new URL(consent.body.url).searchParams.get('code')!;
    const token = await exchange(code, verifier, clientId);
    assert.equal(token.status, 200, JSON.stringify(token.body));
    assert.equal((await asClient('/ghost/api/admin/posts/', token.body.access_token)).status, 200);

    // A metadata URL with no document is refused
    const unknown = 'https://connector.example.com/oauth/missing.json';
    const refused = await browser.send('get', cliRequest('post:browse', unknown).path);
    assert.ok(refused.status >= 400, `${refused.status} ${JSON.stringify(refused.body)}`);
    assert.equal(refused.headers.location, undefined);
  });
});
