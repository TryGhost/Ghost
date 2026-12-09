import assert from 'node:assert/strict';
import sinon from 'sinon';
import * as security from '@tryghost/security';
import { betterAuth } from 'better-auth/minimal';
import { jwt } from 'better-auth/plugins';
import { oauthProvider } from '@better-auth/oauth-provider';
import ObjectId from 'bson-objectid';
import { knex } from '../../../core/server/data/db';
import config from '../../../core/shared/config';
import urlUtils from '../../../core/shared/url-utils';
import { createAuth } from '../../../core/server/auth/better-auth/create-auth';
import {
  APP_OAUTH_MOUNTED_PATHS,
  appOAuthPlugins,
} from '../../../core/server/auth/better-auth/plugins/apps';
import { createKnexAdapter } from '../../../core/server/auth/better-auth/knex-adapter';
import {
  generateGhostId,
  ghostJwtSchema,
  ghostModelOptions,
  ghostOAuthProviderSchema,
} from '../../../core/server/auth/better-auth/ghost-models';
import { appProviderOptions } from '../../../core/server/auth/better-auth/plugins/apps';
import {
  APP_SESSION_GRANT,
  appClientId,
  appUserClient,
} from '../../../core/server/auth/better-auth/plugins/app-clients';
import { APP_TOKEN_PREFIX } from '../../../core/server/auth/app-token-prefix';
import { appTokensAuth, createAppTokens } from '../../../core/server/auth/better-auth/app-tokens';

// @ts-expect-error Test utilities do not have type definitions.
import testUtils from '../../utils';
import { coreAuthDeps } from '../../utils/better-auth-deps';

const allow = () => ({ consume: async () => ({ allowed: true as const }), reset: async () => {} });
const limiters = {
  globalBlock: allow,
  globalReset: allow,
  userLogin: allow,
  userReset: allow,
  sendVerificationCode: allow,
  userVerification: allow,
  verificationEmail: allow,
};

type Logger = Parameters<typeof createAuth>[0]['logger'];

function build({ apps, logger }: { apps: boolean; logger?: Logger }) {
  return createAuth({
    db: knex,
    secret: 'a'.repeat(64),
    sessionMaxAgeMs: config.get('admin:sessionMaxAgeMs'),
    urlUtils,
    password: security.password,
    logger: logger ?? { debug() {}, info() {}, warn() {}, error() {} },
    limiters,
    sendPasswordResetEmail: async () => {},
    isStaffDeviceVerificationEnabled: () => false,
    isEmailMfaRequired: () => false,
    sendDeviceVerificationCode: async () => {},
    getRequestOrigin: (headers) => headers.get('origin'),
    apps,
    ...coreAuthDeps,
  });
}

type AppRoute = { method: string; path: string; serverOnly: boolean };

/** Every route the provider and jwt plugins declare, one per method */
function appRoutes(): AppRoute[] {
  return appOAuthPlugins({
    adminOrigin: urlUtils.getAdminOrigin(),
    appTokenPrefix: APP_TOKEN_PREFIX,
  }).flatMap((plugin) =>
    Object.values(plugin.endpoints).flatMap(({ path, options }) => {
      if (!path) {
        return [];
      }
      const methods = Array.isArray(options.method) ? options.method : [options.method];
      const serverOnly = options.metadata?.SERVER_ONLY === true;
      return methods.map((method: string) => ({ method, path, serverOnly }));
    }),
  );
}

describe("Better Auth's OAuth provider for apps", function () {
  const owner = testUtils.DataGenerator.Content.users[0];
  const origin = urlUtils.getAdminOrigin();
  const url = (path: string) => `${origin}${urlUtils.getSubdir()}/ghost/api/admin/auth${path}`;

  beforeAll(testUtils.teardownDb);
  beforeAll(testUtils.setup('users:roles'));

  afterEach(async function () {
    sinon.restore();
    await knex('oauth_access_tokens').del();
    await knex('oauth_clients').del();
    await knex('oauth_jwks').del();
    await knex('user_sessions').del();
  });

  async function signIn(auth: ReturnType<typeof build>) {
    const response = await auth.handler(
      new Request(url('/sign-in/email'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ email: owner.email, password: owner.password }),
      }),
    );
    assert.equal(response.status, 200);
    return {
      response,
      cookie: response.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; '),
    };
  }

  async function staffSession(auth: ReturnType<typeof build>) {
    const { session } = await auth.api.createVerifiedSession({
      body: { userId: owner.id, origin },
    });
    return session;
  }

  const installationId = () => new ObjectId().toHexString();
  const userClientId = (id: string) => appClientId({ installationId: id, kind: 'user' });

  async function issue(
    auth: ReturnType<typeof build>,
    {
      id,
      sessionId,
      scopes = ['post:browse'],
    }: { id: string; sessionId: string; scopes?: string[] },
  ) {
    const { token } = await auth.api.issueAppUserToken({
      body: { installationId: id, userId: owner.id, sessionId, scopes },
    });
    assert.ok(token);
    return token;
  }

  const validate = async (auth: ReturnType<typeof build>, token: string) =>
    (await auth.api.validateAppToken({ body: { token } })).token;

  const tokenCount = async () =>
    Number((await knex('oauth_access_tokens').count({ count: '*' }))[0].count);

  /**
   * Cuts every token row loose from its staff session, as if tokens or sessions were stored
   * apart, so revoking sessions can't cascade to them and only an explicit delete removes them.
   */
  async function unbindTokens() {
    await knex('oauth_access_tokens').update({ session_id: null });
    assert.ok((await tokenCount()) > 0);
  }

  describe('without apps', function () {
    it('serves none of the provider routes and sends no JWT on session reads', async function () {
      const auth = build({ apps: false });
      const { cookie } = await signIn(auth);

      for (const { method, path } of appRoutes()) {
        const response = await auth.handler(
          new Request(url(path.replace(/:[^/]+/g, 'x')), {
            method,
            headers: {
              cookie,
              origin,
              ...(method === 'GET' ? {} : { 'content-type': 'application/json' }),
            },
            ...(method === 'GET' ? {} : { body: '{}' }),
          }),
        );
        assert.equal(response.status, 404, `${method} ${path}`);
      }
      const session = await auth.handler(new Request(url('/get-session'), { headers: { cookie } }));
      assert.equal(session.status, 200);
      assert.equal(session.headers.get('set-auth-jwt'), null);
    });

    it('says app tokens need a restart, and issues, validates and writes nothing', async function () {
      const auth = build({ apps: false });
      const tokens = createAppTokens({
        isBetterAuth: () => true,
        getAuth: () => appTokensAuth(auth),
      });
      const id = installationId();
      const session = await staffSession(auth);

      assert.equal(tokens.availability(), 'needs_restart');
      await tokens.reconcileClient({
        id,
        active: true,
        scopes: ['post:browse'],
        sessionRevision: 0,
      });
      await assert.rejects(
        tokens.issue({ installationId: id, userId: owner.id, sessionId: session.id, scopes: [] }),
        { statusCode: 500 },
      );
      assert.equal(await tokens.validate(`${APP_TOKEN_PREFIX}unknown`), null);
      assert.equal((await knex('oauth_clients').count({ count: '*' }))[0].count, 0);
    });

    it('revokes sessions without touching app tokens', async function () {
      const auth = build({ apps: false });
      await staffSession(auth);

      await auth.api.revokeUserSessions({ body: { userId: owner.id } });
      await auth.api.revokeAllSessions();

      assert.equal((await knex('user_sessions').count({ count: '*' }))[0].count, 0);
    });
  });

  describe('with apps', function () {
    it('says app tokens are ready', async function () {
      const auth = build({ apps: true });
      const tokens = createAppTokens({
        isBetterAuth: () => true,
        getAuth: () => appTokensAuth(auth),
      });

      assert.equal(tokens.availability(), 'ready');
    });

    it('registers no OpenID scope, so it serves no OpenID configuration', async function () {
      const auth = build({ apps: true });

      await assert.rejects(auth.api.getOpenIdConfig(), { statusCode: 404 });
    });

    it('serves none of the provider or jwt routes, signed in or not', async function () {
      const auth = build({ apps: true });
      const { cookie } = await signIn(auth);

      const disabled = appRoutes().filter(({ path }) => !APP_OAUTH_MOUNTED_PATHS.includes(path));
      assert.ok(disabled.length > 0);
      for (const { method, path } of disabled) {
        const requestPath = path.replace(/:[^/]+/g, 'x');
        for (const variant of [requestPath, `${requestPath}/`, requestPath.toUpperCase()]) {
          for (const headers of [{}, { cookie }] as Array<Record<string, string>>) {
            const response = await auth.handler(
              new Request(url(variant), {
                method,
                headers: {
                  origin,
                  ...headers,
                  ...(method === 'GET' ? {} : { 'content-type': 'application/json' }),
                },
                ...(method === 'GET' ? {} : { body: '{}' }),
              }),
            );
            assert.equal(response.status, 404, `${method} ${variant}`);
          }
        }
      }
      assert.equal((await knex('oauth_clients').count({ count: '*' }))[0].count, 0);
      assert.equal((await knex('oauth_jwks').count({ count: '*' }))[0].count, 0);
    });

    it('leaves no provider or jwt route mounted that is neither disabled nor deliberately kept', async function () {
      const auth = build({ apps: true });
      const disabledPaths: string[] = auth.options.disabledPaths ?? [];

      assert.deepEqual(APP_OAUTH_MOUNTED_PATHS, [] as string[]);
      for (const { path, serverOnly } of appRoutes()) {
        if (serverOnly || APP_OAUTH_MOUNTED_PATHS.includes(path)) {
          continue;
        }
        // disabledPaths compares whole paths, so it can't disable a route with a parameter
        assert.ok(!path.includes(':'), `${path} takes a parameter`);
        assert.ok(disabledPaths.includes(path), `${path} is mounted`);
      }
    });

    it('supports none of the standard grants', async function () {
      const auth = build({ apps: true });

      for (const grantType of ['authorization_code', 'client_credentials', 'refresh_token']) {
        await assert.rejects(
          auth.api.oauth2Token({
            body: {
              grant_type: grantType,
              client_id: 'any',
              client_secret: 'any',
              code: 'any',
              refresh_token: 'any',
            },
          } as never),
          (err: { body?: { error?: string } }) => err.body?.error === 'unsupported_grant_type',
          grantType,
        );
      }
    });

    it('sends no JWT on session reads and serves no session JWT', async function () {
      const auth = build({ apps: true });
      const { cookie } = await signIn(auth);

      const session = await auth.handler(new Request(url('/get-session'), { headers: { cookie } }));
      const jwtToken = await auth.handler(new Request(url('/token'), { headers: { cookie } }));

      assert.equal(session.status, 200);
      assert.equal(session.headers.get('set-auth-jwt'), null);
      assert.equal(jwtToken.status, 404);
    });

    it('writes an unowned, lowercase user client, and repeating it changes nothing', async function () {
      const auth = build({ apps: true });
      const id = installationId();
      const body = {
        installationId: id,
        active: true,
        scopes: ['post:browse', 'tag:browse'],
        sessionRevision: 0,
      };

      await auth.api.reconcileAppClient({ body });
      const first = await knex('oauth_clients')
        .where({ client_id: userClientId(id) })
        .first();
      await auth.api.reconcileAppClient({ body });
      const rows = await knex('oauth_clients');

      assert.equal(rows.length, 1);
      assert.deepEqual(rows[0], first);
      assert.equal(first.client_id, first.client_id.toLowerCase());
      assert.equal(first.user_id, null);
      assert.equal(first.disabled, 0);
      assert.deepEqual(JSON.parse(first.redirect_uris), []);
      assert.deepEqual(JSON.parse(first.scopes), ['post:browse', 'tag:browse']);
    });

    it('updates the client when the installation changes', async function () {
      const auth = build({ apps: true });
      const id = installationId();

      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: false, scopes: ['tag:browse'], sessionRevision: 0 },
      });
      const row = await knex('oauth_clients')
        .where({ client_id: userClientId(id) })
        .first();

      assert.equal(row.disabled, 1);
      assert.deepEqual(JSON.parse(row.scopes), ['tag:browse']);
    });

    it('deletes the tokens of a client it enables again', async function () {
      const auth = build({ apps: true });
      const id = installationId();
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });
      const kept = await issue(auth, { id, sessionId: (await staffSession(auth)).id });
      // A token that outlived the suspension, such as one issued while it was being written
      await knex('oauth_clients')
        .where({ client_id: userClientId(id) })
        .update({ disabled: true });

      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });

      assert.equal(await tokenCount(), 0);
      assert.equal(await validate(auth, kept.accessToken), null);
    });

    it("keeps the client row in the provider's own layout", async function () {
      // The provider's create-client, on the same tables, with what Ghost's client sets
      const reference = betterAuth({
        baseURL: origin,
        basePath: `${urlUtils.getSubdir()}/ghost/api/admin/auth`,
        secret: 'a'.repeat(64),
        database: createKnexAdapter({ db: knex }),
        ...ghostModelOptions,
        emailAndPassword: {
          enabled: true,
          password: {
            hash: (password) => security.password.hash(password),
            verify: ({ hash, password }) => security.password.compare(password, hash),
          },
        },
        plugins: [
          jwt({ schema: ghostJwtSchema, disableSettingJwtHeader: true }),
          oauthProvider({
            ...appProviderOptions({ adminOrigin: origin, appTokenPrefix: APP_TOKEN_PREFIX }),
            scopes: ['post:browse'],
            // Ghost's provider supports no grant, so it registers no client of its own
            grantTypes: ['authorization_code'],
            clientPrivileges: () => true,
          }),
        ],
        telemetry: { enabled: false },
        advanced: { database: { generateId: generateGhostId } },
      });
      const { headers } = await reference.api.signInEmail({
        body: { email: owner.email, password: owner.password },
        returnHeaders: true,
      });
      const cookie = headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ');
      const id = installationId();
      const ghostClient = appUserClient({
        installationId: id,
        active: true,
        scopes: [],
        sessionRevision: 0,
      });
      const created = await reference.api.adminCreateOAuthClient({
        headers: new Headers({ cookie }),
        body: {
          // The provider only registers grants its token endpoint serves
          grant_types: ['authorization_code'],
          response_types: ['code'],
          redirect_uris: ['https://app.example/callback'],
          scope: 'post:browse',
          token_endpoint_auth_method: 'none',
          application_type: 'web',
          skip_consent: true,
          enable_end_session: false,
          require_pkce: true,
          metadata: ghostClient.metadata,
        },
      });
      await build({ apps: true }).api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });

      const providerRow = await knex('oauth_clients')
        .where({ client_id: created.client_id })
        .first();
      const ghostRow = await knex('oauth_clients')
        .where({ client_id: ghostClient.clientId })
        .first();
      const shape = (value: unknown) => {
        if (value === null || value === undefined) {
          return 'null';
        }
        if (typeof value === 'string' && /^[[{]/.test(value)) {
          return Array.isArray(JSON.parse(value)) ? 'array' : 'object';
        }
        return typeof value;
      };
      const shapes = (row: Record<string, unknown>) =>
        Object.fromEntries(Object.entries(row).map(([column, value]) => [column, shape(value)]));

      // Ghost's client is the only unowned one
      assert.equal(providerRow.user_id, owner.id);
      assert.deepEqual(
        { ...shapes(ghostRow), user_id: 'string' },
        { ...shapes(providerRow), user_id: 'string' },
      );
      assert.deepEqual(JSON.parse(ghostRow.metadata), JSON.parse(providerRow.metadata));
    });

    it('issues a prefixed, opaque app user token for an hour, with no refresh or ID token', async function () {
      const auth = build({ apps: true });
      const id = installationId();
      const session = await staffSession(auth);
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });

      const before = Date.now();
      const token = await issue(auth, { id, sessionId: session.id });
      const after = Date.now();
      const rows = await knex('oauth_access_tokens');
      const validated = await validate(auth, token.accessToken);

      assert.ok(token.accessToken.startsWith(APP_TOKEN_PREFIX));
      assert.equal(rows.length, 1);
      assert.equal(rows[0].session_id, session.id);
      assert.equal(rows[0].user_id, owner.id);
      // Stored hashed
      assert.notEqual(rows[0].token, token.accessToken.slice(APP_TOKEN_PREFIX.length));
      assert.equal(
        await knex('oauth_refresh_tokens')
          .count({ count: '*' })
          .first()
          .then((r) => r?.count),
        0,
      );
      assert.equal(token.expiresIn, 3600);
      // Issued in whole seconds, between the two timestamps
      const expiresAt = new Date(rows[0].expires_at).getTime();
      assert.ok(expiresAt >= before - 1000 + 3600_000, `expires ${expiresAt - before}ms after`);
      assert.ok(expiresAt <= after + 3600_000, `expires ${expiresAt - after}ms after`);
      assert.deepEqual(validated, {
        installationId: id,
        userId: owner.id,
        session: { id: session.id, expiresAt: new Date(session.expiresAt), origin },
      });
    });

    it("holds a token to the client's scopes", async function () {
      const auth = build({ apps: true });
      const id = installationId();
      const session = await staffSession(auth);
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });

      const token = await issue(auth, {
        id,
        sessionId: session.id,
        scopes: ['post:browse', 'post:destroy', 'openid', 'offline_access'],
      });

      const row = await knex('oauth_access_tokens').first();
      assert.ok(await validate(auth, token.accessToken));
      assert.deepEqual(JSON.parse(row.scopes), ['post:browse']);
    });

    it('issues nothing for a disabled or missing client', async function () {
      const auth = build({ apps: true });
      const id = installationId();
      const session = await staffSession(auth);
      const body = { installationId: id, userId: owner.id, sessionId: session.id, scopes: [] };

      assert.deepEqual(await auth.api.issueAppUserToken({ body }), {
        token: null,
        refused: 'client_unavailable',
      });
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: false, scopes: ['post:browse'], sessionRevision: 0 },
      });
      assert.deepEqual(await auth.api.issueAppUserToken({ body }), {
        token: null,
        refused: 'client_unavailable',
      });
    });

    it('issues nothing for a user who is gone', async function () {
      const auth = build({ apps: true });
      const id = installationId();
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });

      assert.deepEqual(
        await auth.api.issueAppUserToken({
          body: {
            installationId: id,
            userId: new ObjectId().toHexString(),
            sessionId: (await staffSession(auth)).id,
            scopes: [],
          },
        }),
        { token: null, refused: 'user_not_found' },
      );
    });

    it("issues nothing in a staff session that is gone, unverified, expired or another user's", async function () {
      const auth = build({ apps: true });
      const id = installationId();
      const editor = testUtils.DataGenerator.Content.users[2];
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });
      const refusedIn = async (sessionId: string) =>
        auth.api.issueAppUserToken({
          body: { installationId: id, userId: owner.id, sessionId, scopes: [] },
        });
      const refused = { token: null, refused: 'session_unavailable' };

      assert.deepEqual(await refusedIn(new ObjectId().toHexString()), refused);

      const unverified = await staffSession(auth);
      await knex('user_sessions').where({ id: unverified.id }).update({ verified: false });
      assert.deepEqual(await refusedIn(unverified.id), refused);

      const expired = await staffSession(auth);
      await knex('user_sessions')
        .where({ id: expired.id })
        .update({ expires_at: new Date(Date.now() - 1000) });
      assert.deepEqual(await refusedIn(expired.id), refused);

      const { session: editorSession } = await auth.api.createVerifiedSession({
        body: { userId: editor.id, origin },
      });
      assert.deepEqual(await refusedIn(editorSession.id), refused);

      assert.equal(await tokenCount(), 0);
    });

    it('issues a token no longer than its staff session has left', async function () {
      const auth = build({ apps: true });
      const id = installationId();
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });
      const session = await staffSession(auth);
      const sessionExpiresAt = new Date(Date.now() + 600_000);
      await knex('user_sessions')
        .where({ id: session.id })
        .update({ expires_at: sessionExpiresAt });

      const token = await issue(auth, { id, sessionId: session.id });
      const [row] = await knex('oauth_access_tokens');

      assert.ok(token.expiresIn > 590 && token.expiresIn <= 600, `expiresIn ${token.expiresIn}`);
      assert.ok(new Date(row.expires_at).getTime() <= sessionExpiresAt.getTime());
    });

    it('refuses a token once its session is gone or its client is disabled', async function () {
      const auth = build({ apps: true });
      const id = installationId();
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });

      const signedOut = await issue(auth, { id, sessionId: (await staffSession(auth)).id });
      await knex('user_sessions').del();
      assert.equal(await validate(auth, signedOut.accessToken), null);

      // Disabled behind reconcile's back, so the token row is still there
      const disabled = await issue(auth, { id, sessionId: (await staffSession(auth)).id });
      await knex('oauth_clients')
        .where({ client_id: userClientId(id) })
        .update({ disabled: true });
      assert.equal(await validate(auth, disabled.accessToken), null);
      await knex('oauth_clients')
        .where({ client_id: userClientId(id) })
        .update({ disabled: false });

      const deactivated = await issue(auth, { id, sessionId: (await staffSession(auth)).id });
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: false, scopes: ['post:browse'], sessionRevision: 0 },
      });
      assert.equal(await validate(auth, deactivated.accessToken), null);
      assert.equal((await knex('oauth_access_tokens').count({ count: '*' }))[0].count, 0);
    });

    it('deletes the tokens of a client that is deleted', async function () {
      const auth = build({ apps: true });
      const id = installationId();
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });
      const token = await issue(auth, { id, sessionId: (await staffSession(auth)).id });

      await knex('oauth_clients')
        .where({ client_id: userClientId(id) })
        .del();

      assert.equal(await tokenCount(), 0);
      assert.equal(await validate(auth, token.accessToken), null);
    });

    it('refuses a token whose client is gone once the provider has accepted it', async function () {
      const auth = build({ apps: true });
      const id = installationId();
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });
      const token = await issue(auth, { id, sessionId: (await staffSession(auth)).id });

      // The provider looks the client up first; a store without a foreign key may lose it after
      const { adapter } = await auth.$context;
      const findOne = adapter.findOne.bind(adapter);
      let clientLookups = 0;
      sinon.stub(adapter, 'findOne').callsFake(async (query: Parameters<typeof findOne>[0]) => {
        const row = await findOne(query);
        if (query.model !== ghostOAuthProviderSchema.oauthClient.modelName) {
          return row;
        }
        clientLookups += 1;
        return clientLookups > 1 ? null : row;
      });

      assert.equal(await validate(auth, token.accessToken), null);
      assert.equal(clientLookups, 2);
      assert.equal(await tokenCount(), 1);
    });

    it('refuses a token once its staff session is unverified or has expired', async function () {
      const auth = build({ apps: true });
      const id = installationId();
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });
      const session = await staffSession(auth);
      const token = await issue(auth, { id, sessionId: session.id });
      assert.ok(await validate(auth, token.accessToken));

      await knex('user_sessions').where({ id: session.id }).update({ verified: false });
      assert.equal(await validate(auth, token.accessToken), null);

      await knex('user_sessions')
        .where({ id: session.id })
        .update({ verified: true, expires_at: new Date(Date.now() - 1000) });
      assert.equal(await validate(auth, token.accessToken), null);
    });

    it("refuses a token bound to another user's staff session", async function () {
      const auth = build({ apps: true });
      const id = installationId();
      const editor = testUtils.DataGenerator.Content.users[2];
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });
      const { session } = await auth.api.createVerifiedSession({
        body: { userId: editor.id, origin },
      });
      const token = await issue(auth, { id, sessionId: (await staffSession(auth)).id });

      // Issuing refuses another user's session, so the row is moved to one
      await knex('oauth_access_tokens').update({ session_id: session.id });

      assert.equal(await validate(auth, token.accessToken), null);
    });

    describe('when the adapter returns an unexpected staff session row', function () {
      type Row = Record<string, unknown>;

      /** Changes every staff session row the adapter returns, as a different store might */
      async function changeSessionRows(auth: ReturnType<typeof build>, change: (row: Row) => Row) {
        const { adapter } = await auth.$context;
        const findOne = adapter.findOne.bind(adapter);
        sinon.stub(adapter, 'findOne').callsFake(async (query: Parameters<typeof findOne>[0]) => {
          const row = await findOne<Row>(query);
          return query.model === 'session' && row ? change(row) : row;
        });
      }

      const malformed: [string, (row: Row) => Row][] = [
        ['an expiry that is not a date', (row) => ({ ...row, expiresAt: 'not a date' })],
        ['no user', ({ userId: _userId, ...row }) => row],
        ['no id', ({ id: _id, ...row }) => row],
      ];

      it('issues nothing in a session whose row is malformed', async function () {
        const auth = build({ apps: true });
        const id = installationId();
        await auth.api.reconcileAppClient({
          body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
        });

        for (const [what, change] of malformed) {
          const session = await staffSession(auth);
          await changeSessionRows(auth, change);
          assert.deepEqual(
            await auth.api.issueAppUserToken({
              body: { installationId: id, userId: owner.id, sessionId: session.id, scopes: [] },
            }),
            { token: null, refused: 'session_unavailable' },
            what,
          );
          sinon.restore();
        }
        assert.equal(await tokenCount(), 0);
      });

      it('refuses a token whose session row is malformed', async function () {
        const auth = build({ apps: true });
        const id = installationId();
        await auth.api.reconcileAppClient({
          body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
        });

        for (const [what, change] of malformed) {
          const token = await issue(auth, { id, sessionId: (await staffSession(auth)).id });
          await changeSessionRows(auth, change);
          assert.equal(await validate(auth, token.accessToken), null, what);
          sinon.restore();
        }
      });

      // Not an expiry as a string: the provider compares the row's expiresAt with a Date itself
      // and, since 1.7.29, refuses one it can't compare. The adapter always returns a Date.
      it('accepts a row with columns it does not read', async function () {
        const auth = build({ apps: true });
        const id = installationId();
        await auth.api.reconcileAppClient({
          body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
        });
        const session = await staffSession(auth);
        await changeSessionRows(auth, (row) => ({ ...row, unread: 'column' }));

        const token = await issue(auth, { id, sessionId: session.id });

        assert.deepEqual(await validate(auth, token.accessToken), {
          installationId: id,
          userId: owner.id,
          session: { id: session.id, expiresAt: new Date(session.expiresAt), origin },
        });
      });
    });

    it("deletes a user's tokens across every app with their staff sessions", async function () {
      const auth = build({ apps: true });
      const [first, second] = [installationId(), installationId()];
      const session = await staffSession(auth);
      for (const id of [first, second]) {
        await auth.api.reconcileAppClient({
          body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
        });
      }
      const firstToken = await issue(auth, { id: first, sessionId: session.id });
      await issue(auth, { id: second, sessionId: session.id });
      assert.ok(await validate(auth, firstToken.accessToken));
      await unbindTokens();

      await auth.api.revokeUserSessions({ body: { userId: owner.id } });

      assert.equal(await tokenCount(), 0);
    });

    it("deletes a user's app tokens itself, not through their staff sessions", async function () {
      const auth = build({ apps: true });
      const id = installationId();
      const editor = testUtils.DataGenerator.Content.users[2];
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });
      await issue(auth, { id, sessionId: (await staffSession(auth)).id });
      const { session: editorSession } = await auth.api.createVerifiedSession({
        body: { userId: editor.id, origin },
      });
      await auth.api.issueAppUserToken({
        body: { installationId: id, userId: editor.id, sessionId: editorSession.id, scopes: [] },
      });
      await unbindTokens();

      await auth.api.revokeUserSessions({ body: { userId: owner.id } });

      const left = await knex('oauth_access_tokens').select('user_id');
      assert.deepEqual(
        left.map((row) => row.user_id),
        [editor.id],
      );
    });

    it('deletes every app token with every staff session', async function () {
      const auth = build({ apps: true });
      const id = installationId();
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });
      await issue(auth, { id, sessionId: (await staffSession(auth)).id });
      await unbindTokens();

      await auth.api.revokeAllSessions();

      assert.equal(await tokenCount(), 0);
    });

    it("deletes the user's app tokens when they change their password natively", async function () {
      const auth = build({ apps: true });
      const id = installationId();
      const { cookie } = await signIn(auth);
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });
      await issue(auth, { id, sessionId: (await staffSession(auth)).id });
      await unbindTokens();

      const response = await auth.handler(
        new Request(url('/change-password'), {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin, cookie },
          body: JSON.stringify({ currentPassword: owner.password, newPassword: owner.password }),
        }),
      );

      assert.equal(response.status, 200);
      assert.equal(await tokenCount(), 0);
    });

    describe('when deleting the app tokens fails', function () {
      const failure = new Error('delete failed');

      /** An instance whose app token deletes fail, and the errors it logs */
      async function buildFailingDeletes() {
        const errors: unknown[] = [];
        const auth = build({
          apps: true,
          logger: { debug() {}, info() {}, warn() {}, error: (...args) => errors.push(args) },
        });
        const id = installationId();
        await auth.api.reconcileAppClient({
          body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
        });
        await issue(auth, { id, sessionId: (await staffSession(auth)).id });
        const { adapter } = await auth.$context;
        const deleteMany = adapter.deleteMany.bind(adapter);
        sinon
          .stub(adapter, 'deleteMany')
          .callsFake((query) =>
            query.model === 'oauthAccessToken' ? Promise.reject(failure) : deleteMany(query),
          );
        return { auth, errors };
      }

      const sessionCount = async () =>
        Number((await knex('user_sessions').count({ count: '*' }))[0].count);

      it("still ends the user's sessions, and logs the failure", async function () {
        const { auth, errors } = await buildFailingDeletes();

        await auth.api.revokeUserSessions({ body: { userId: owner.id } });

        assert.equal(await sessionCount(), 0);
        assert.ok(errors.flat().includes(failure));
      });

      it('still ends every session, and logs the failure', async function () {
        const { auth, errors } = await buildFailingDeletes();

        await auth.api.revokeAllSessions();

        assert.equal(await sessionCount(), 0);
        assert.ok(errors.flat().includes(failure));
      });

      it('still changes the password natively, and logs the failure', async function () {
        const { auth, errors } = await buildFailingDeletes();
        const { cookie } = await signIn(auth);

        const response = await auth.handler(
          new Request(url('/change-password'), {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin, cookie },
            body: JSON.stringify({ currentPassword: owner.password, newPassword: owner.password }),
          }),
        );

        assert.equal(response.status, 200);
        assert.ok(errors.flat().includes(failure));
      });
    });

    it("refuses a token whose client doesn't say it is that installation's user client", async function () {
      const auth = build({ apps: true });
      const [id, other] = [installationId(), installationId()];
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });
      const token = await issue(auth, { id, sessionId: (await staffSession(auth)).id });

      await knex('oauth_clients')
        .where({ client_id: userClientId(id) })
        .update({
          metadata: JSON.stringify({ ghost_app_installation_id: other, ghost_app_client: 'user' }),
        });

      assert.equal(await validate(auth, token.accessToken), null);
      assert.deepEqual(
        await auth.api.issueAppUserToken({
          body: {
            installationId: id,
            userId: owner.id,
            sessionId: (await staffSession(auth)).id,
            scopes: [],
          },
        }),
        { token: null, refused: 'client_unavailable' },
      );
    });

    it('refuses an unknown or unprefixed token', async function () {
      const auth = build({ apps: true });

      assert.equal(await validate(auth, `${APP_TOKEN_PREFIX}unknown`), null);
      assert.equal(await validate(auth, 'not-a-token'), null);
    });

    it("shuts the user client and its tokens out of the provider's routes", async function () {
      const auth = build({ apps: true });
      const id = installationId();
      const { cookie } = await signIn(auth);
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });
      const clientId = userClientId(id);
      const { accessToken } = await issue(auth, { id, sessionId: (await staffSession(auth)).id });
      const form = (path: string, fields: Record<string, string>) =>
        auth.handler(
          new Request(url(path), {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded', origin, cookie },
            body: new URLSearchParams({ client_id: clientId, ...fields }),
          }),
        );

      const responses = {
        authorize: await auth.handler(
          new Request(
            url(
              `/oauth2/authorize?${new URLSearchParams({
                client_id: clientId,
                response_type: 'code',
                scope: 'post:browse',
                code_challenge: 'a'.repeat(43),
                code_challenge_method: 'S256',
                prompt: 'none',
              })}`,
            ),
            { headers: { cookie, accept: 'application/json' } },
          ),
        ),
        clientCredentials: await form('/oauth2/token', {
          grant_type: 'client_credentials',
          scope: 'post:browse',
        }),
        ownGrant: await form('/oauth2/token', { grant_type: APP_SESSION_GRANT }),
        // A public client needs only its id, so anyone holding a token could revoke it
        revoke: await form('/oauth2/revoke', { token: accessToken }),
        introspect: await form('/oauth2/introspect', { token: accessToken }),
        userinfo: await auth.handler(
          new Request(url('/oauth2/userinfo'), {
            headers: { authorization: `Bearer ${accessToken}` },
          }),
        ),
      };

      for (const [name, response] of Object.entries(responses)) {
        assert.equal(response.status, 404, name);
      }
      assert.equal(await tokenCount(), 1);
    });

    it("refuses the user client's own grant at the token endpoint, even on the server", async function () {
      const auth = build({ apps: true });
      const id = installationId();
      await auth.api.reconcileAppClient({
        body: { installationId: id, active: true, scopes: ['post:browse'], sessionRevision: 0 },
      });

      await assert.rejects(
        auth.api.oauth2Token({
          body: {
            grant_type: APP_SESSION_GRANT,
            client_id: userClientId(id),
            scope: 'post:browse',
          },
        } as never),
        (err: { body?: { error?: string } }) => err.body?.error === 'unsupported_grant_type',
      );
      assert.equal((await knex('oauth_access_tokens').count({ count: '*' }))[0].count, 0);
    });
  });
});
