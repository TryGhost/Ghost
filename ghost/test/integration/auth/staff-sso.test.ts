import assert from 'node:assert/strict';
import * as security from '@tryghost/security';
import nock from 'nock';
import { OAuth2Server } from 'oauth2-mock-server';
import { knex } from '../../../core/server/data/db';
import config from '../../../core/shared/config';
import urlUtils from '../../../core/shared/url-utils';
import { createAuth } from '../../../shared/better-auth/create-auth';
import { acceptInviteForSso } from '../../../core/server/auth/better-auth/sso-invites';
import { applyConfigRequiredTransition } from '../../../core/server/auth/better-auth/sso-required-transition';
import { isStaffSsoAvailable } from '../../../bootstrap/staff-sso';
import {
  type SsoPluginFactory,
  SSO_SESSION_MAX_AGE_MS,
  STAFF_SSO_PROVIDER_ID,
  type StaffSsoProvider,
} from '../../../shared/better-auth/plugins/staff-sso';
import { SSO_RECOVERY_SIGN_IN } from '../../../shared/better-auth/plugins/sso-enforcement';
import legacySession from '../../../core/server/auth/session';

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

const isSQLite = ['sqlite3', 'better-sqlite3'].includes(knex.client.config.client);

/**
 * Spike (P-PLA-407 SSO): team SSO end to end against a mock OIDC provider,
 * through Better Auth's handler on Ghost's MySQL test database.
 */
describe.skipIf(isSQLite)('Staff SSO (spike)', function () {
  const [owner, admin, editor] = testUtils.DataGenerator.Content.users;
  const origin = urlUtils.getAdminOrigin();
  const url = (path: string) => `${origin}${urlUtils.getSubdir()}/ghost/api/admin/auth${path}`;

  const idp = new OAuth2Server();
  let claims: Record<string, unknown> = {};
  let required = false;
  let ssoPlugin: SsoPluginFactory;
  let revokedTokens = 0;

  beforeAll(async function () {
    ssoPlugin = (await import('@better-auth/sso')).sso;
    await idp.issuer.keys.generate('RS256');
    await idp.start(0, 'localhost');
    // Applies to the access token too, which Better Auth doesn't read
    idp.service.on('beforeTokenSigning', (token) => Object.assign(token.payload, claims));
  });
  afterAll(async function () {
    await idp.stop();
  });

  beforeAll(testUtils.teardownDb);
  beforeAll(testUtils.setup('users:roles'));

  beforeEach(async function () {
    // The mock provider is a real local server; the global setup blocks net connect per test
    nock.enableNetConnect(/localhost/);
    claims = {};
    required = false;
    revokedTokens = 0;
    await knex('user_sessions').del();
    await knex('user_accounts').whereNot({ provider_id: 'credential' }).del();
    await knex('sso_providers').del();
    await knex('users').update({ status: 'active' });
  });

  const providerConfig = (): StaffSsoProvider => {
    const issuer = idp.issuer.url!;
    return {
      issuer,
      domain: 'example.com',
      oidcConfig: {
        issuer,
        clientId: 'ghost-client',
        clientSecret: 'shhh',
        pkce: true,
        discoveryEndpoint: `${issuer}/.well-known/openid-configuration`,
        authorizationEndpoint: `${issuer}/authorize`,
        tokenEndpoint: `${issuer}/token`,
        jwksEndpoint: `${issuer}/jwks`,
        scopes: ['openid', 'email', 'profile'],
      },
    };
  };

  /** The provider as Admin would store it: one row, secret inside oidc_config */
  async function storeProvider() {
    const { issuer, domain, oidcConfig } = providerConfig();
    const now = new Date();
    await knex('sso_providers').insert({
      id: '6a0000000000000000000001',
      provider_id: STAFF_SSO_PROVIDER_ID,
      issuer,
      domain,
      oidc_config: JSON.stringify(oidcConfig),
      user_id: owner.id,
      created_at: now,
      updated_at: now,
    });
  }

  type BuildOptions = {
    fromConfig?: boolean;
    deviceVerification?: boolean;
    urlUtils?: Parameters<typeof createAuth>[0]['urlUtils'];
  };

  const build = (options: BuildOptions = {}) => createAuth(buildDeps(options));

  function buildDeps({
    fromConfig = false,
    deviceVerification = true,
    urlUtils: urls = urlUtils,
  }: BuildOptions = {}): Parameters<typeof createAuth>[0] {
    return {
      db: knex,
      secret: 'a'.repeat(64),
      sessionMaxAgeMs: config.get('admin:sessionMaxAgeMs'),
      urlUtils: urls,
      password: security.password,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      limiters,
      sendPasswordResetEmail: async () => {},
      // On, so a sign-in that isn't SSO would need an email code
      isStaffDeviceVerificationEnabled: () => deviceVerification,
      isEmailMfaRequired: () => false,
      sendDeviceVerificationCode: async () => {},
      getRequestOrigin: (headers) =>
        legacySession.getOriginOfRequest({ headers: Object.fromEntries(headers) } as never),
      apps: false,
      ...coreAuthDeps,
      staffSso: {
        sso: ssoPlugin,
        configProvider: fromConfig ? providerConfig() : null,
        acceptInvite: acceptInviteForSso,
        privateIssuerOrigins: [new URL(idp.issuer.url!).origin],
        isSsoRequired: async () => required,
        isOwner: async (userId) => userId === owner.id,
        revokeStaffTokens: async () => {
          revokedTokens += 1;
        },
        setRequired: async (value) => {
          required = value;
        },
      },
    };
  }

  const cookiesOf = (response: Response) =>
    response.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');

  /** Browser round trip: Ghost → provider's authorize endpoint → Ghost's callback */
  async function ssoSignIn(auth: ReturnType<typeof build>, idTokenClaims: Record<string, unknown>) {
    claims = idTokenClaims;
    const start = await auth.handler(
      new Request(url('/sign-in/sso'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({
          providerId: STAFF_SSO_PROVIDER_ID,
          callbackURL: `${origin}/ghost/`,
          errorCallbackURL: `${origin}/ghost/#/signin`,
        }),
      }),
    );
    assert.equal(start.status, 200, await start.clone().text());
    const { url: authorizeUrl } = await start.json();
    assert.ok(authorizeUrl.startsWith(`${idp.issuer.url}/authorize`));
    const redirectUri = new URL(authorizeUrl).searchParams.get('redirect_uri');

    const atIdp = await fetch(authorizeUrl, { redirect: 'manual' });
    const callback = atIdp.headers.get('location')!;
    assert.ok(callback.startsWith(redirectUri!));

    const done = await auth.handler(
      new Request(callback, { headers: { cookie: cookiesOf(start) } }),
    );
    return {
      redirectUri,
      status: done.status,
      location: done.headers.get('location') ?? '',
      cookie: cookiesOf(done),
    };
  }

  const verified = (email: string, sub = `sub-${email}`) => ({
    sub,
    email,
    email_verified: true,
    name: 'From the IdP',
  });

  async function sessionsOf(userId: string) {
    return knex('user_sessions').where({ user_id: userId });
  }

  describe('sign-in', function () {
    it('uses a stable callback URL on the admin origin', async function () {
      await storeProvider();
      const { redirectUri } = await ssoSignIn(build(), verified(owner.email));
      assert.equal(
        redirectUri,
        `${origin}${urlUtils.getSubdir()}/ghost/api/admin/auth/sso/callback/${STAFF_SSO_PROVIDER_ID}`,
      );
    });

    it('is off by default in config until GA', async function () {
      // Undefined under legacy, false by default under better-auth
      const enabled = config.get('auth:sso:enabled') === true;
      assert.equal(enabled, false);
      assert.equal(isStaffSsoAvailable(enabled), false);
      // The test database has in-development tables
      assert.equal(isStaffSsoAvailable(true), true);
    });

    it('is not served without staffSso deps (off, or no in-development tables)', async function () {
      const off = createAuth({
        ...buildDeps(),
        staffSso: undefined,
      });
      const response = await off.handler(
        new Request(url('/sign-in/sso'), {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin },
          body: JSON.stringify({
            providerId: STAFF_SSO_PROVIDER_ID,
            callbackURL: `${origin}/ghost/`,
          }),
        }),
      );
      assert.equal(response.status, 404);
    });

    it('puts the callback on a separate admin domain and subdirectory', async function () {
      await storeProvider();
      const adminOrigin = 'https://admin.example.net';
      const separate = build({
        urlUtils: {
          getAdminOrigin: () => adminOrigin,
          getSiteUrl: () => 'https://example.net/blog/',
          getAdminUrl: () => `${adminOrigin}/blog/`,
          getSubdir: () => '/blog',
          isSSL: () => true,
        },
      });
      const start = await separate.handler(
        new Request(`${adminOrigin}/blog/ghost/api/admin/auth/sign-in/sso`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: adminOrigin },
          body: JSON.stringify({
            providerId: STAFF_SSO_PROVIDER_ID,
            callbackURL: `${adminOrigin}/blog/ghost/`,
          }),
        }),
      );
      assert.equal(start.status, 200, await start.clone().text());
      const { url: authorizeUrl } = await start.json();
      assert.equal(
        new URL(authorizeUrl).searchParams.get('redirect_uri'),
        `${adminOrigin}/blog/ghost/api/admin/auth/sso/callback/${STAFF_SSO_PROVIDER_ID}`,
      );
    });

    it('signs existing staff in to a verified 7-day session, skipping the email code', async function () {
      await storeProvider();
      const before = Date.now();
      const result = await ssoSignIn(build(), verified(owner.email));

      assert.equal(result.status, 302);
      assert.equal(result.location, `${origin}/ghost/`);
      assert.match(result.cookie, /ghost-admin-api-session=/);

      const [session] = await sessionsOf(owner.id);
      assert.equal(session.verified, 1);
      assert.equal(session.method, 'sso');
      assert.equal(session.origin, origin);
      const lifetime = new Date(session.expires_at).getTime() - before;
      assert.ok(
        lifetime <= SSO_SESSION_MAX_AGE_MS + 5_000 && lifetime > SSO_SESSION_MAX_AGE_MS - 5_000,
        `lifetime ${lifetime}`,
      );

      // Bound to the provider's subject, never through emailVerified
      const account = await knex('user_accounts')
        .where({ user_id: owner.id, provider_id: STAFF_SSO_PROVIDER_ID })
        .first();
      assert.equal(account.account_id, `sub-${owner.email}`);
    });

    it('works with a config provider and no row', async function () {
      const result = await ssoSignIn(build({ fromConfig: true }), verified(admin.email));
      assert.equal(result.status, 302);
      assert.equal((await sessionsOf(admin.id)).length, 1);
    });

    it('matches email case-insensitively', async function () {
      await storeProvider();
      const result = await ssoSignIn(build(), verified(editor.email.toUpperCase()));
      assert.equal(result.location, `${origin}/ghost/`);
      assert.equal((await sessionsOf(editor.id)).length, 1);
    });

    it('works with the session gate: the session reaches /get-session', async function () {
      await storeProvider();
      const auth = build();
      const { cookie } = await ssoSignIn(auth, verified(owner.email));
      const response = await auth.handler(
        new Request(url('/get-session'), { headers: { cookie } }),
      );
      const body = await response.json();
      assert.equal(body.user.id, owner.id);
    });

    for (const [name, idTokenClaims, code] of [
      ['an unknown email', verified('stranger@example.com'), 'SSO_ACCOUNT_NOT_FOUND'],
      ['a wrong domain', verified('jbloggs@example.org'), 'SSO_EMAIL_DOMAIN_NOT_ALLOWED'],
      [
        'email_verified false',
        { ...verified(owner.email), email_verified: false },
        'SSO_EMAIL_NOT_VERIFIED',
      ],
      [
        'no email_verified claim',
        { sub: 'x', email: owner.email, name: 'x' },
        'SSO_EMAIL_NOT_VERIFIED',
      ],
    ] as const) {
      it(`refuses ${name}`, async function () {
        await storeProvider();
        const result = await ssoSignIn(build(), idTokenClaims);
        assert.equal(result.status, 302);
        const location = new URL(result.location);
        assert.equal(location.searchParams.get('error'), code);
        assert.doesNotMatch(result.cookie, /ghost-admin-api-session=[^;]/);
        assert.equal((await knex('user_sessions').count('* as n'))[0].n, 0);
      });
    }

    it('refuses a second identity for the same user (recycled email)', async function () {
      await storeProvider();
      await ssoSignIn(build(), verified(owner.email, 'first-sub'));
      await knex('user_sessions').del();

      const result = await ssoSignIn(build(), verified(owner.email, 'second-sub'));
      assert.equal(new URL(result.location).searchParams.get('error'), 'SSO_ACCOUNT_MISMATCH');
    });

    it('refuses a suspended user, and unlocks a locked one', async function () {
      await storeProvider();
      await knex('users').where({ id: admin.id }).update({ status: 'inactive' });
      const suspended = await ssoSignIn(build(), verified(admin.email));
      assert.equal(new URL(suspended.location).searchParams.get('error'), 'ACCOUNT_SUSPENDED');
      assert.equal((await sessionsOf(admin.id)).length, 0);

      await knex('users').where({ id: admin.id }).update({ status: 'locked' });
      const locked = await ssoSignIn(build(), verified(admin.email));
      assert.equal(locked.location, `${origin}/ghost/`);
      const user = await knex('users').where({ id: admin.id }).first();
      assert.equal(user.status, 'active');
    });

    it('accepts a pending invite with its role, in one transaction', async function () {
      await storeProvider();
      const role = await knex('roles').where({ name: 'Editor' }).first();
      const now = new Date();
      await knex('invites').insert({
        id: '6a0000000000000000000002',
        role_id: role.id,
        status: 'sent',
        token: 'invite-token',
        email: 'newbie@example.com',
        expires: Date.now() + 60_000,
        created_at: now,
      });

      const result = await ssoSignIn(build(), verified('newbie@example.com'));
      assert.equal(result.location, `${origin}/ghost/`, result.location);

      const user = await knex('users').where({ email: 'newbie@example.com' }).first();
      assert.ok(user);
      const roles = await knex('roles_users').where({ user_id: user.id });
      assert.deepEqual(
        roles.map((r) => r.role_id),
        [role.id],
      );
      assert.equal(await knex('invites').where({ email: 'newbie@example.com' }).first(), undefined);
      assert.equal((await sessionsOf(user.id)).length, 1);
    });

    it('rolls back an accepted invite when the sign-in fails afterwards', async function () {
      await storeProvider();
      const role = await knex('roles').where({ name: 'Author' }).first();
      const now = new Date();
      await knex('invites').insert({
        id: '6a0000000000000000000003',
        role_id: role.id,
        status: 'sent',
        token: 'invite-token-2',
        email: 'rollback@example.com',
        expires: Date.now() + 60_000,
        created_at: now,
      });
      // The subject is already bound to someone else, so linking conflicts after the invite is accepted
      await ssoSignIn(build(), verified(owner.email, 'taken-sub'));

      const result = await ssoSignIn(build(), verified('rollback@example.com', 'taken-sub'));
      assert.ok(new URL(result.location).searchParams.get('error'));
      assert.equal(await knex('users').where({ email: 'rollback@example.com' }).first(), undefined);
      assert.ok(await knex('invites').where({ email: 'rollback@example.com' }).first());
    });
  });

  describe('config required transition at boot', function () {
    it('enforces once when required turns on, and again after it was turned off', async function () {
      let enforced = 0;
      const boot = (requiredInConfig: boolean) =>
        applyConfigRequiredTransition({
          db: knex,
          required: requiredInConfig,
          enforce: async () => {
            enforced += 1;
          },
        });

      assert.equal(await boot(false), 'unchanged');
      assert.equal(await boot(true), 'enforced');
      assert.equal(await boot(true), 'unchanged');
      assert.equal(await boot(false), 'cleared');
      assert.equal(await boot(true), 'enforced');
      assert.equal(enforced, 2);
    });
  });

  describe('Require SSO', function () {
    it('refuses password sign-in, including through auth.api', async function () {
      await storeProvider();
      required = true;
      const auth = build({ deviceVerification: false });
      const response = await auth.handler(
        new Request(url('/sign-in/email'), {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin },
          body: JSON.stringify({ email: owner.email, password: owner.password }),
        }),
      );
      assert.equal(response.status, 403);
      assert.equal((await response.json()).code, 'SSO_REQUIRED');

      await assert.rejects(
        auth.api.signInEmail({ body: { email: owner.email, password: owner.password } }),
        (err: { body?: { code?: string } }) => err.body?.code === 'SSO_REQUIRED',
      );
    });

    it('is switched on only from an SSO session, signs out the rest and returns recovery codes', async function () {
      await storeProvider();
      const auth = build({ deviceVerification: false });
      const password = await auth.api.signInEmail({
        body: { email: admin.email, password: admin.password },
      });
      await assert.rejects(
        auth.api.requireSso({ body: { sessionToken: password.token } }),
        (err: { body?: { code?: string } }) => err.body?.code === 'SSO_SESSION_REQUIRED',
      );
      const ownerPassword = await auth.api.signInEmail({
        body: { email: owner.email, password: owner.password },
      });

      await ssoSignIn(auth, verified(owner.email));
      const sso = await knex('user_sessions').where({ user_id: owner.id, method: 'sso' }).first();
      const { recoveryCodes } = await auth.api.requireSso({ body: { sessionToken: sso.token } });

      assert.equal(recoveryCodes.length, 10);
      assert.equal(required, true);
      assert.equal(revokedTokens, 1);
      const left = await knex('user_sessions').select('token', 'method');
      assert.deepEqual(left, [{ token: sso.token, method: 'sso' }], JSON.stringify(left));
      assert.notEqual(ownerPassword.token, sso.token);
    });

    it('lets the Owner in with password plus a single-use recovery code', async function () {
      await storeProvider();
      const auth = build({ deviceVerification: false });
      await ssoSignIn(auth, verified(owner.email));
      const sso = await knex('user_sessions').where({ user_id: owner.id, method: 'sso' }).first();
      const { recoveryCodes } = await auth.api.requireSso({ body: { sessionToken: sso.token } });

      const recover = (body: Record<string, string>) =>
        auth.handler(
          new Request(url(SSO_RECOVERY_SIGN_IN), {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin },
            body: JSON.stringify(body),
          }),
        );

      // Wrong password keeps the code
      const wrong = await recover({ email: owner.email, password: 'nope', code: recoveryCodes[0] });
      assert.equal(wrong.status, 401);

      const ok = await recover({
        email: owner.email,
        password: owner.password,
        code: recoveryCodes[0].toUpperCase(),
      });
      assert.equal(ok.status, 200);
      assert.match(cookiesOf(ok), /ghost-admin-api-session=/);

      const reused = await recover({
        email: owner.email,
        password: owner.password,
        code: recoveryCodes[0],
      });
      assert.equal(reused.status, 401);

      // Not for anyone but the Owner
      const notOwner = await recover({
        email: admin.email,
        password: admin.password,
        code: recoveryCodes[1],
      });
      assert.equal(notOwner.status, 401);
    });
  });
});
