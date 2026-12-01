import assert from 'node:assert/strict';
import * as security from '@tryghost/security';
import nock from 'nock';
import { OAuth2Server } from 'oauth2-mock-server';
import { knex } from '../../../core/server/data/db';
import config from '../../../core/shared/config';
import urlUtils from '../../../core/shared/url-utils';
import { createAuth } from '../../../shared/better-auth/create-auth';
import { buildTeamSso as buildFromConfig } from '../../../bootstrap/team-sso';
import type { TeamSsoDeps } from '../../../shared/better-auth';
import {
  TEAM_SSO_PROVIDER_ID,
  TEAM_SSO_SESSION_MAX_AGE_MS,
} from '../../../shared/better-auth/plugins/team-sso';
import {
  clearStaleTeamSsoAccounts,
  TEAM_SSO_FINGERPRINT_IDENTIFIER,
} from '../../../shared/better-auth/team-sso-bindings';
import { acceptInviteForTeamSso } from '../../../core/server/auth/better-auth/team-sso-invites';
import legacySession from '../../../core/server/auth/session';

// @ts-expect-error Test utilities do not have type definitions.
import testUtils from '../../utils';
import { coreAuthDeps } from '../../utils/better-auth-deps';

type TeamSsoBoot = TeamSsoDeps;

// As boot does it: bootstrap builds it from config, then the module clears stale bindings
async function buildTeamSso({
  sso,
  logger,
}: {
  sso: Parameters<typeof buildFromConfig>[0]['sso'];
  db: unknown;
  logger: typeof silent;
}) {
  const built = await buildFromConfig({ sso, logger, acceptInvite: acceptInviteForTeamSso });
  if (built) {
    await clearStaleTeamSsoAccounts(knex, built.provider, logger);
  }
  return built;
}

// Never blocks; the rate limits have their own tests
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
const silent = { debug() {}, info() {}, warn() {}, error() {} };

const isSQLite = ['sqlite3', 'better-sqlite3'].includes(knex.client.config.client);

/**
 * Team SSO end to end: real HTTP round trips between Better Auth's handler and
 * a mock OIDC provider, on Ghost's MySQL test database.
 */
describe.skipIf(isSQLite)('Team SSO', function () {
  const [owner, admin, editor] = testUtils.DataGenerator.Content.users;
  const origin = urlUtils.getAdminOrigin();
  const url = (path: string) => `${origin}${urlUtils.getSubdir()}/ghost/api/admin/auth${path}`;

  const idp = new OAuth2Server();
  let claims: Record<string, unknown> = {};
  let teamSso: TeamSsoBoot;

  const ssoConfig = (overrides: Record<string, unknown> = {}) => ({
    issuer: idp.issuer.url!,
    clientId: 'ghost-client',
    clientSecret: 'shhh',
    domain: 'example.com',
    emailVerifiedClaim: 'email_verified',
    allowPrivateIssuer: true,
    ...overrides,
  });

  beforeAll(async function () {
    await idp.issuer.keys.generate('RS256');
    await idp.start(0, 'localhost');
    // Applies to the access token too, which Better Auth doesn't read
    idp.service.on('beforeTokenSigning', (token) => Object.assign(token.payload, claims));
    // Better Auth reads userinfo when the provider has one, as real providers do
    idp.service.on('beforeUserinfo', (response) => {
      response.body = { ...claims };
    });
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
    await knex('user_sessions').del();
    await knex('user_accounts').whereNot({ provider_id: 'credential' }).del();
    await knex('users').update({ status: 'active' });
    teamSso = (await buildTeamSso({ sso: ssoConfig(), db: knex, logger: silent }))!;
  });

  type UrlUtils = Parameters<typeof createAuth>[0]['urlUtils'];

  function build(
    options: { deviceVerification?: boolean; urls?: UrlUtils; sso?: TeamSsoBoot } = {},
  ) {
    const { deviceVerification = true, urls = urlUtils as UrlUtils } = options;
    // An explicit `sso: undefined` means Team SSO is off
    const sso = Object.hasOwn(options, 'sso') ? options.sso : teamSso;
    return createAuth({
      db: knex,
      secret: 'a'.repeat(64),
      sessionMaxAgeMs: config.get('admin:sessionMaxAgeMs'),
      urlUtils: urls,
      password: security.password,
      logger: silent,
      limiters,
      sendPasswordResetEmail: async () => {},
      // On, so a sign-in that isn't Team SSO would need an emailed code
      isStaffDeviceVerificationEnabled: () => deviceVerification,
      isEmailMfaRequired: () => false,
      sendDeviceVerificationCode: async () => {},
      getRequestOrigin: (headers) =>
        legacySession.getOriginOfRequest({ headers: Object.fromEntries(headers) } as never),
      apps: false,
      ...coreAuthDeps,
      teamSso: sso,
    });
  }

  const cookiesOf = (response: Response) =>
    response.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');

  async function startSignIn(auth: ReturnType<typeof build>, body: Record<string, unknown> = {}) {
    return auth.handler(
      new Request(url('/sign-in/sso'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({
          callbackURL: `${origin}/ghost/`,
          errorCallbackURL: `${origin}/ghost/#/signin`,
          ...body,
        }),
      }),
    );
  }

  /** Browser round trip: Ghost, the provider's authorize endpoint, Ghost's callback */
  async function signIn(auth: ReturnType<typeof build>, idTokenClaims: Record<string, unknown>) {
    claims = idTokenClaims;
    const start = await startSignIn(auth);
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
      error: new URL(done.headers.get('location') ?? origin).searchParams.get('error'),
      cookie: cookiesOf(done),
    };
  }

  const verified = (email: string, sub = `sub-${email}`) => ({
    sub,
    email,
    email_verified: true,
    name: 'From the provider',
  });

  const sessionsOf = (userId: string) => knex('user_sessions').where({ user_id: userId });

  it('is not served when auth:sso is not set', async function () {
    assert.equal(await buildTeamSso({ sso: undefined, db: knex, logger: silent }), undefined);
    const response = await startSignIn(build({ sso: undefined }));
    assert.equal(response.status, 404, await response.clone().text());
  });

  it('stays off, without failing boot, when the provider cannot be reached', async function () {
    const errors: unknown[] = [];
    const built = await buildTeamSso({
      sso: ssoConfig({ issuer: 'http://localhost:9/unreachable' }),
      db: knex,
      logger: { ...silent, error: (...args: unknown[]) => errors.push(args) },
    });
    assert.equal(built, undefined);
    assert.equal(errors.length, 1);
  });

  it('refuses a private provider unless allowPrivateIssuer is set', async function () {
    const built = await buildTeamSso({
      sso: ssoConfig({ allowPrivateIssuer: false }),
      db: knex,
      logger: silent,
    });
    const response = await startSignIn(build({ sso: built }));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'discovery_private_host');
  });

  it('uses a stable callback URL on the admin origin', async function () {
    const { redirectUri } = await signIn(build(), verified(owner.email));
    assert.equal(
      redirectUri,
      `${origin}${urlUtils.getSubdir()}/ghost/api/admin/auth/sso/callback/${TEAM_SSO_PROVIDER_ID}`,
    );
  });

  it('puts the callback on a separate admin domain and subdirectory', async function () {
    const adminOrigin = 'https://admin.example.net';
    const auth = build({
      urls: {
        getSiteUrl: () => 'https://example.net/blog/',
        getAdminUrl: () => `${adminOrigin}/blog/`,
        getAdminOrigin: () => adminOrigin,
        getSubdir: () => '/blog',
        isSSL: () => true,
      },
    });
    const start = await auth.handler(
      new Request(`${adminOrigin}/blog/ghost/api/admin/auth/sign-in/sso`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: adminOrigin },
        body: JSON.stringify({ callbackURL: `${adminOrigin}/blog/ghost/` }),
      }),
    );
    assert.equal(start.status, 200, await start.clone().text());
    const { url: authorizeUrl } = await start.json();
    assert.equal(
      new URL(authorizeUrl).searchParams.get('redirect_uri'),
      `${adminOrigin}/blog/ghost/api/admin/auth/sso/callback/${TEAM_SSO_PROVIDER_ID}`,
    );
  });

  it('always uses the configured provider, whatever the client sends', async function () {
    const response = await startSignIn(build(), {
      providerId: 'someone-else',
      email: 'x@elsewhere.example',
      domain: 'elsewhere.example',
    });
    assert.equal(response.status, 200);
    const { url: authorizeUrl } = await response.json();
    assert.ok(authorizeUrl.startsWith(`${idp.issuer.url}/authorize`));
  });

  it('serves none of the plugin’s provider management or SAML routes', async function () {
    const auth = build();
    for (const path of ['/sso/register', '/sso/providers', '/sso/saml2/sp/metadata']) {
      const response = await auth.handler(new Request(url(path), { headers: { origin } }));
      assert.equal(response.status, 404, path);
    }
  });

  it('signs existing staff in to a verified 7-day session, skipping the emailed code', async function () {
    const before = Date.now();
    const result = await signIn(build(), verified(owner.email));

    assert.equal(result.status, 302);
    assert.equal(result.location, `${origin}/ghost/`);
    assert.match(result.cookie, /ghost-admin-api-session=/);

    const [session] = await sessionsOf(owner.id);
    assert.equal(session.verified, 1);
    assert.equal(session.method, 'team_sso');
    assert.equal(session.origin, origin);
    const lifetime = new Date(session.expires_at).getTime() - before;
    assert.ok(
      lifetime <= TEAM_SSO_SESSION_MAX_AGE_MS + 5_000 &&
        lifetime > TEAM_SSO_SESSION_MAX_AGE_MS - 5_000,
      `lifetime ${lifetime}`,
    );

    // Bound to the provider's subject, never through emailVerified
    const account = await knex('user_accounts')
      .where({ user_id: owner.id, provider_id: TEAM_SSO_PROVIDER_ID })
      .first();
    assert.equal(account.account_id, `sub-${owner.email}`);
  });

  it('keeps the configured lifetime for password sessions', async function () {
    const auth = build({ deviceVerification: false });
    const result = await auth.api.signInEmail({
      body: { email: admin.email, password: admin.password },
    });
    const row = await knex('user_sessions').where({ token: result.token }).first();
    assert.equal(row.method, null);
    assert.ok(new Date(row.expires_at).getTime() - Date.now() > TEAM_SSO_SESSION_MAX_AGE_MS * 2);
  });

  it('matches email case-insensitively', async function () {
    const result = await signIn(build(), verified(editor.email.toUpperCase()));
    assert.equal(result.location, `${origin}/ghost/`);
    assert.equal((await sessionsOf(editor.id)).length, 1);
  });

  it('passes the session gate: the session reaches /get-session', async function () {
    const auth = build();
    const { cookie } = await signIn(auth, verified(owner.email));
    const response = await auth.handler(new Request(url('/get-session'), { headers: { cookie } }));
    const body = await response.json();
    assert.equal(body.user.id, owner.id);
  });

  for (const [name, idTokenClaims, code] of [
    ['an unknown email', verified('stranger@example.com'), 'SSO_ACCOUNT_NOT_FOUND'],
    ['a wrong domain', verified('jbloggs@example.org'), 'SSO_EMAIL_DOMAIN_NOT_ALLOWED'],
    ['a subdomain', verified('jbloggs@mail.example.com'), 'SSO_EMAIL_DOMAIN_NOT_ALLOWED'],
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
      const result = await signIn(build(), idTokenClaims);
      assert.equal(result.status, 302);
      assert.equal(result.error, code);
      assert.doesNotMatch(result.cookie, /ghost-admin-api-session=[^;]/);
      assert.equal((await knex('user_sessions').count('* as n'))[0].n, 0);
    });
  }

  it('reads the verified-email claim configured for Microsoft Entra ID', async function () {
    const entra = (await buildTeamSso({
      sso: ssoConfig({ emailVerifiedClaim: 'xms_edov' }),
      db: knex,
      logger: silent,
    }))!;
    const unverified = await signIn(build({ sso: entra }), verified(owner.email));
    assert.equal(unverified.error, 'SSO_EMAIL_NOT_VERIFIED');

    const { email_verified: _, ...rest } = verified(owner.email);
    const result = await signIn(build({ sso: entra }), { ...rest, xms_edov: true });
    assert.equal(result.location, `${origin}/ghost/`);
  });

  it('refuses a second identity for the same user (a recycled email)', async function () {
    await signIn(build(), verified(owner.email, 'first-sub'));
    await knex('user_sessions').del();

    const result = await signIn(build(), verified(owner.email, 'second-sub'));
    assert.equal(result.error, 'SSO_ACCOUNT_MISMATCH');
  });

  it('refuses a suspended user, and unlocks a locked one', async function () {
    await knex('users').where({ id: admin.id }).update({ status: 'inactive' });
    const suspended = await signIn(build(), verified(admin.email));
    assert.equal(suspended.error, 'ACCOUNT_SUSPENDED');
    assert.equal((await sessionsOf(admin.id)).length, 0);

    await knex('users').where({ id: admin.id }).update({ status: 'locked' });
    const locked = await signIn(build(), verified(admin.email));
    assert.equal(locked.location, `${origin}/ghost/`);
    const user = await knex('users').where({ id: admin.id }).first();
    assert.equal(user.status, 'active');
  });

  async function invite(email: string, roleName: string, id: string) {
    const role = await knex('roles').where({ name: roleName }).first();
    await knex('invites').insert({
      id,
      role_id: role.id,
      status: 'sent',
      token: `invite-${id}`,
      email,
      expires: Date.now() + 60_000,
      created_at: new Date(),
    });
    return role;
  }

  it('accepts a pending invite with its role', async function () {
    const role = await invite('newbie@example.com', 'Editor', '6a0000000000000000000002');

    const result = await signIn(build(), verified('newbie@example.com'));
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

  it('rolls an accepted invite back when the sign-in fails afterwards', async function () {
    await invite('rollback@example.com', 'Author', '6a0000000000000000000003');
    // The subject is bound to someone else, so linking conflicts after the invite is accepted
    await signIn(build(), verified(owner.email, 'taken-sub'));

    const result = await signIn(build(), verified('rollback@example.com', 'taken-sub'));
    assert.ok(result.error);
    assert.equal(await knex('users').where({ email: 'rollback@example.com' }).first(), undefined);
    assert.ok(await knex('invites').where({ email: 'rollback@example.com' }).first());
  });

  it('clears stale bindings when the issuer or client ID changes', async function () {
    await signIn(build(), verified(owner.email, 'old-sub'));
    const bound = () =>
      knex('user_accounts').where({ provider_id: TEAM_SSO_PROVIDER_ID }).count('* as n');
    assert.equal((await bound())[0].n, 1);

    // Same provider again: kept
    await buildTeamSso({ sso: ssoConfig(), db: knex, logger: silent });
    assert.equal((await bound())[0].n, 1);

    // New client ID: subjects are new, so the old binding goes
    const changed = (await buildTeamSso({
      sso: ssoConfig({ clientId: 'new-client' }),
      db: knex,
      logger: silent,
    }))!;
    assert.equal((await bound())[0].n, 0);
    const markers = await knex('verifications').where({
      identifier: TEAM_SSO_FINGERPRINT_IDENTIFIER,
    });
    assert.equal(markers.length, 1);

    await knex('user_sessions').del();
    const result = await signIn(build({ sso: changed }), verified(owner.email, 'new-sub'));
    assert.equal(result.location, `${origin}/ghost/`);
  });
});
