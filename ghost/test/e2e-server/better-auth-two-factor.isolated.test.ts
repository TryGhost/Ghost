import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import sinon from 'sinon';
import request from 'supertest';
const {
  startGhost,
  fixtureManager,
  configUtils,
  mockManager,
  resetRateLimits,
} = require('../utils/e2e-framework');
const db = require('../../core/server/data/db');
const jobsService = require('../../core/server/services/jobs-service');
const stripe = require('../../core/server/services/stripe');
const sentry = require('../../core/shared/sentry');
const DataGenerator = require('../utils/fixtures/data-generator');

const isSQLite = ['sqlite3', 'better-sqlite3'].includes(db.knex.client.config.client);

const [owner, administrator, editor] = DataGenerator.Content.users;
const SIGN_IN_CODE = /^(\d{6}) is your Ghost sign in verification code$/;
const TURNED_ON = /^Two-step verification is on for /;
// Device verification's answer when a sign-in needs the emailed code
const EMAIL_CODE_STEP = {
  twoFactorRedirect: true,
  twoFactorMethods: ['otp'],
  twoFactorReason: 'new-device',
};

/** RFC 6238 with the authenticator-app defaults (SHA-1, 6 digits, 30 seconds) */
function totp(base32Secret: string, at = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of base32Secret.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  }
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const hmac = crypto.createHmac('sha1', key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const value = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return value.toString().padStart(6, '0');
}

/** A code no window around now accepts */
function wrongCode(secret: string) {
  const valid = [-30_000, 0, 30_000].map((offset) => totp(secret, Date.now() + offset));
  let code = '000000';
  while (valid.includes(code)) {
    code = String(Number(code) + 1).padStart(6, '0');
  }
  return code;
}

// Authenticator apps on Better Auth's twoFactor, behind `staffAuthenticatorApp`
describe.skipIf(isSQLite)('Staff authenticator apps under auth:engine better-auth', function () {
  const sandbox = sinon.createSandbox();
  const adminOrigin = 'http://localhost:2369';
  const host = new URL(adminOrigin).host;
  let app: Parameters<typeof request>[0];

  // One browser's cookies
  class Browser {
    cookies = new Map<string, string>();

    header() {
      return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    }

    async send(method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object) {
      const agent = request(app);
      const response = await agent[method](path)
        .set('Host', host)
        .set('Origin', adminOrigin)
        .set('Cookie', this.header())
        .send(body);
      for (const cookie of [response.headers['set-cookie'] ?? []].flat() as string[]) {
        const [pair] = cookie.split(';');
        const name = pair.slice(0, pair.indexOf('='));
        const value = pair.slice(pair.indexOf('=') + 1);
        if (value && !/max-age=0/i.test(cookie)) {
          this.cookies.set(name, value);
        } else {
          this.cookies.delete(name);
        }
      }
      return response;
    }

    auth(path: string, body: object = {}) {
      return this.send('post', `/ghost/api/admin/auth${path}`, body);
    }

    status() {
      return this.send('get', '/ghost/api/admin/auth/two-factor/status');
    }

    signIn(user: { email: string; password: string }, extra: object = {}) {
      return this.auth('/sign-in/email', { email: user.email, password: user.password, ...extra });
    }

    me() {
      return this.send('get', '/ghost/api/admin/users/me/');
    }
  }

  /** Resets a user's password to the same one through the emailed link; returns the answer */
  async function resetPassword(user: { email: string; password: string }) {
    const browser = new Browser();
    await expectStatus(
      browser.send('post', '/ghost/api/admin/authentication/password_reset/', {
        password_reset: [{ email: user.email }],
      }),
      200,
    );
    // The reset email is sent after the response
    const email = await mockManager.assert.sentEmailEventually({ subject: 'Reset Password' });
    const token = email.text.match(/\/reset\/([^/]+)\//)?.[1];
    return expectStatus(
      browser.send('put', '/ghost/api/admin/authentication/password_reset/', {
        password_reset: [{ token, newPassword: user.password, ne2Password: user.password }],
      }),
      200,
    );
  }

  async function expectStatus(pending: Promise<request.Response>, status: number) {
    const response = await pending;
    assert.equal(response.status, status, JSON.stringify(response.body));
    return response;
  }

  const sessionsOf = (userId: string) => db.knex('user_sessions').where({ user_id: userId });

  /** Signs in on a trusted first login and adds an app; returns its secret and backup codes */
  async function enrol(user: { id: string; email: string; password: string }) {
    await db.knex('users').where({ id: user.id }).update({ last_seen: null });
    const browser = new Browser();
    await expectStatus(browser.signIn(user), 200);
    const setup = await expectStatus(browser.auth('/two-factor/setup'), 200);
    const { secret, backupCodes } = setup.body as { secret: string; backupCodes: string[] };
    await expectStatus(browser.auth('/two-factor/setup/verify', { code: totp(secret) }), 200);
    mockManager.assert.sentEmail({ to: user.email, subject: TURNED_ON });
    await db.knex('users').where({ id: user.id }).update({ last_seen: new Date() });
    return { browser, secret, backupCodes };
  }

  beforeAll(async function () {
    configUtils.set('sentry:disabled', true);
    sandbox.stub(sentry, 'captureException');
    sandbox.stub(sentry, 'captureMessage');
    configUtils.set('auth:engine', 'better-auth');
    configUtils.set('url', `${adminOrigin}/`);

    app = await startGhost({ backend: true, frontend: false, server: false });
    await fixtureManager.init('users');
  });

  beforeEach(async function () {
    configUtils.set('url', `${adminOrigin}/`);
    configUtils.set('security:staffDeviceVerification', true);
    await resetRateLimits();
    await db.knex('user_sessions').del();
    await db.knex('user_two_factors').del();
    await db.knex('verifications').del();
    await db.knex('users').update({ status: 'active', last_seen: new Date() });
    mockManager.mockMail();
    mockManager.mockLabsEnabled('staffAuthenticatorApp');
  });

  afterEach(async function () {
    mockManager.restore();
    await configUtils.restore();
  });

  afterAll(async function () {
    sandbox.restore();
    try {
      await jobsService.shutdown();
    } finally {
      await stripe.shutdown();
      await configUtils.restore();
    }
  });

  it('publishes authenticator apps and the native client on the Admin site response', async function () {
    const on = await expectStatus(new Browser().send('get', '/ghost/api/admin/site/'), 200);
    assert.deepEqual(on.body.site.auth, {
      engine: 'better-auth',
      client: 'better-auth',
      methods: { totp: true },
    });

    mockManager.mockLabsDisabled('staffAuthenticatorApp');
    const off = await expectStatus(new Browser().send('get', '/ghost/api/admin/site/'), 200);
    assert.deepEqual(off.body.site.auth, {
      engine: 'better-auth',
      client: 'better-auth',
      methods: { totp: false },
    });
  });

  it('adds an app once its first code is confirmed', async function () {
    await db.knex('users').where({ id: owner.id }).update({ last_seen: null });
    const browser = new Browser();
    await expectStatus(browser.signIn(owner), 200);
    assert.deepEqual((await expectStatus(browser.status(), 200)).body, {
      enabled: false,
      backupCodesRemaining: null,
      required: false,
      setupRequired: false,
    });

    const setup = await expectStatus(browser.auth('/two-factor/setup'), 200);
    const { totpURI, secret, backupCodes } = setup.body;
    assert.match(totpURI, /^otpauth:\/\/totp\//);
    assert.equal(new URL(totpURI).searchParams.get('secret'), secret);
    assert.equal(backupCodes.length, 10);
    for (const code of backupCodes) {
      assert.match(code, /^[a-z2-9]{4}-[a-z2-9]{4}$/);
    }
    // Unconfirmed: sign-in doesn't ask for the app yet
    assert.equal((await expectStatus(browser.status(), 200)).body.enabled, false);

    const wrong = await expectStatus(
      browser.auth('/two-factor/setup/verify', { code: wrongCode(secret) }),
      401,
    );
    assert.equal(wrong.body.code, 'INVALID_CODE');
    await expectStatus(browser.auth('/two-factor/setup/verify', { code: totp(secret) }), 200);
    mockManager.assert.sentEmail({ to: owner.email, subject: TURNED_ON });

    assert.deepEqual((await expectStatus(browser.status(), 200)).body, {
      enabled: true,
      backupCodesRemaining: 10,
      required: false,
      setupRequired: false,
    });
    const [row] = await db.knex('user_two_factors').where({ user_id: owner.id });
    assert.equal(row.verified, 1);
    assert.notEqual(row.secret, secret);
    // Setting up again is refused while an app is on
    await expectStatus(browser.auth('/two-factor/setup'), 400);
  });

  it('keeps one confirmable setup when two start at once', async function () {
    await db.knex('users').where({ id: owner.id }).update({ last_seen: null });
    const browser = new Browser();
    await expectStatus(browser.signIn(owner), 200);
    const before = (await db.knex('users').where({ id: owner.id }).first()).updated_at;

    const setups = await Promise.all([
      expectStatus(browser.auth('/two-factor/setup'), 200),
      expectStatus(browser.auth('/two-factor/setup'), 200),
    ]);

    assert.equal((await db.knex('user_two_factors').where({ user_id: owner.id })).length, 1);
    assert.deepEqual((await db.knex('users').where({ id: owner.id }).first()).updated_at, before);
    const confirmed = [];
    for (const setup of setups) {
      const response = await browser.auth('/two-factor/setup/verify', {
        code: totp(setup.body.secret),
      });
      confirmed.push(response.status);
    }
    assert.deepEqual(
      confirmed.filter((status) => status === 200),
      [200],
      JSON.stringify(confirmed),
    );
    assert.equal((await expectStatus(browser.status(), 200)).body.enabled, true);
  });

  it('never leaves a confirmed app replaced when setup starts during confirming', async function () {
    await db.knex('users').where({ id: owner.id }).update({ last_seen: null });
    const browser = new Browser();
    await expectStatus(browser.signIn(owner), 200);

    for (let round = 0; round < 10; round += 1) {
      await db.knex('user_two_factors').where({ user_id: owner.id }).del();
      const { body } = await expectStatus(browser.auth('/two-factor/setup'), 200);
      const [confirm, start] = await Promise.all([
        browser.auth('/two-factor/setup/verify', { code: totp(body.secret) }),
        browser.auth('/two-factor/setup'),
      ]);
      const { enabled } = (await expectStatus(browser.status(), 200)).body;
      const outcome = JSON.stringify({ confirm: confirm.status, start: start.status, enabled });
      if (confirm.status === 200) {
        assert.equal(enabled, true, outcome);
        assert.equal(start.body.code, 'TOTP_ALREADY_ENABLED', outcome);
      } else {
        assert.equal(enabled, false, outcome);
        assert.equal(confirm.body.code, 'TWO_FACTOR_SETUP_REPLACED', outcome);
      }
      await db.knex('user_two_factors').where({ user_id: owner.id }).del();
    }
  });

  it('signs in with an app code instead of an email code', async function () {
    const { secret } = await enrol(owner);
    const browser = new Browser();

    const signIn = await expectStatus(browser.signIn(owner), 200);
    assert.deepEqual(signIn.body, { twoFactorRedirect: true, twoFactorMethods: ['totp'] });
    assert.equal((await sessionsOf(owner.id)).length, 1, 'only the enrolling session');
    mockManager.assert.sentEmailCount(1);
    await expectStatus(browser.me(), 403);

    const wrong = await expectStatus(
      browser.auth('/two-factor/verify-totp', { code: wrongCode(secret) }),
      401,
    );
    assert.equal(wrong.body.code, 'INVALID_CODE');

    await expectStatus(browser.auth('/two-factor/verify-totp', { code: totp(secret) }), 200);
    await expectStatus(browser.me(), 200);
    const sessions = await sessionsOf(owner.id);
    assert.equal(sessions.length, 2);
    assert.ok(sessions.every((session: { verified: number }) => session.verified === 1));
    mockManager.assert.sentEmailCount(1);
  });

  it('accepts each backup code once, in any case and without the dash', async function () {
    const { backupCodes } = await enrol(owner);
    const [code] = backupCodes;
    const typed = code.replace('-', '').toUpperCase();

    const browser = new Browser();
    await expectStatus(browser.signIn(owner), 200);
    await expectStatus(browser.auth('/two-factor/verify-backup-code', { code: typed }), 200);
    await expectStatus(browser.me(), 200);
    assert.equal((await expectStatus(browser.status(), 200)).body.backupCodesRemaining, 9);

    const again = new Browser();
    await expectStatus(again.signIn(owner), 200);
    const reused = await expectStatus(again.auth('/two-factor/verify-backup-code', { code }), 401);
    assert.equal(reused.body.code, 'INVALID_BACKUP_CODE');
  });

  it('trusts a device for the app, which stands in for the email code', async function () {
    const { secret } = await enrol(owner);
    mockManager.mockSetting('require_email_mfa', true);
    const browser = new Browser();
    await expectStatus(browser.signIn(owner), 200);
    await expectStatus(
      browser.auth('/two-factor/verify-totp', { code: totp(secret), trustDevice: true }),
      200,
    );
    assert.ok(browser.cookies.has('ghost-admin-two-factor-trust'));
    await expectStatus(browser.auth('/sign-out'), 200);

    const signIn = await expectStatus(browser.signIn(owner), 200);
    assert.equal(signIn.body.twoFactorRedirect, undefined);
    await expectStatus(browser.me(), 200);
    mockManager.assert.sentEmailCount(1);

    // Another browser still needs the app
    const elsewhere = await expectStatus(new Browser().signIn(owner), 200);
    assert.equal(elsewhere.body.twoFactorRedirect, true);
  });

  it('keeps a session from using the sign-in steps', async function () {
    await db.knex('users').where({ id: owner.id }).update({ last_seen: null });
    const browser = new Browser();
    await expectStatus(browser.signIn(owner), 200);
    const { secret } = (await expectStatus(browser.auth('/two-factor/setup'), 200)).body;

    // Without the pending sign-in's cookie the step has nothing to verify, and the app stays off
    await expectStatus(browser.auth('/two-factor/verify-totp', { code: totp(secret) }), 401);
    assert.equal((await expectStatus(browser.status(), 200)).body.enabled, false);
  });

  it('refuses an app user on the compatibility sign-in, which has no app step', async function () {
    await enrol(owner);
    const response = await expectStatus(
      new Browser().send('post', '/ghost/api/admin/session/', {
        username: owner.email,
        password: owner.password,
      }),
      403,
    );
    assert.equal(
      response.body.errors[0].message,
      'Your account signs in with an authenticator app. Refresh Ghost Admin to sign in.',
    );
    assert.equal(response.headers['set-cookie'], undefined);
  });

  it('signs a user with an app out on a password reset, so they sign in with it again', async function () {
    const { browser } = await enrol(administrator);

    const reset = await resetPassword(administrator);
    assert.equal(reset.headers['set-cookie'], undefined);
    assert.equal((await sessionsOf(administrator.id)).length, 0);
    await expectStatus(browser.me(), 403);

    const signIn = await expectStatus(new Browser().signIn(administrator), 200);
    assert.deepEqual(signIn.body, { twoFactorRedirect: true, twoFactorMethods: ['totp'] });
  });

  it('falls back to the email code with the flag off, so nobody is locked out', async function () {
    await enrol(owner);
    mockManager.mockLabsDisabled('staffAuthenticatorApp');
    const browser = new Browser();

    const signIn = await expectStatus(browser.signIn(owner), 200);
    assert.deepEqual(signIn.body, EMAIL_CODE_STEP);
    const sent = mockManager.assert.sentEmail({ to: owner.email, subject: SIGN_IN_CODE });
    const code = SIGN_IN_CODE.exec(sent.subject)![1];
    await expectStatus(browser.auth('/device-verification/verify', { code }), 200);
    await expectStatus(browser.me(), 200);

    await expectStatus(browser.status(), 404);
    await expectStatus(browser.auth('/two-factor/setup'), 404);
    await expectStatus(browser.auth('/two-factor/verify-totp', { code: '123456' }), 404);
  });

  it('leaves staff without an app on the email code', async function () {
    await enrol(owner);
    const signIn = await expectStatus(new Browser().signIn(administrator), 200);
    assert.deepEqual(signIn.body, EMAIL_CODE_STEP);
  });

  it('asks for a code before turning the app off, then signs out everywhere else', async function () {
    const { browser, secret } = await enrol(owner);
    const elsewhere = new Browser();
    await expectStatus(elsewhere.signIn(owner), 200);
    await expectStatus(elsewhere.auth('/two-factor/verify-totp', { code: totp(secret) }), 200);

    await expectStatus(browser.auth('/two-factor/disable', {}), 400);
    const wrong = await expectStatus(
      browser.auth('/two-factor/disable', { code: wrongCode(secret) }),
      401,
    );
    assert.equal(wrong.body.code, 'INVALID_CODE');
    await expectStatus(browser.auth('/two-factor/disable', { code: totp(secret) }), 200);

    assert.equal((await expectStatus(browser.status(), 200)).body.enabled, false);
    assert.equal((await db.knex('user_two_factors').where({ user_id: owner.id })).length, 0);
    await expectStatus(browser.me(), 200);
    await expectStatus(elsewhere.me(), 403);
    mockManager.assert.sentEmail({
      to: owner.email,
      subject: /^Two-step verification is off for /,
    });
    // Sign-in is back to the email code
    const signIn = await expectStatus(new Browser().signIn(owner), 200);
    assert.deepEqual(signIn.body, EMAIL_CODE_STEP);
  });

  it('asks for a code before making new backup codes', async function () {
    const { browser, secret, backupCodes } = await enrol(owner);

    await expectStatus(browser.auth('/two-factor/backup-codes', { code: wrongCode(secret) }), 401);
    // A backup code works too, and is spent
    const made = await expectStatus(
      browser.auth('/two-factor/backup-codes', { code: backupCodes[0] }),
      200,
    );
    assert.equal(made.body.backupCodes.length, 10);
    assert.equal(made.body.backupCodes.filter((c: string) => backupCodes.includes(c)).length, 0);
    mockManager.assert.sentEmail({ to: owner.email, subject: /^New backup codes for / });

    const signIn = new Browser();
    await expectStatus(signIn.signIn(owner), 200);
    await expectStatus(
      signIn.auth('/two-factor/verify-backup-code', { code: backupCodes[1] }),
      401,
    );
    await expectStatus(
      signIn.auth('/two-factor/verify-backup-code', { code: made.body.backupCodes[0] }),
      200,
    );
  });

  it('pauses sign-in after five wrong codes, without ending it', async function () {
    const { secret } = await enrol(owner);
    const browser = new Browser();
    await expectStatus(browser.signIn(owner), 200);
    const wrong = wrongCode(secret);

    for (let attempt = 0; attempt < 5; attempt++) {
      await expectStatus(browser.auth('/two-factor/verify-totp', { code: wrong }), 401);
    }
    const paused = await expectStatus(
      browser.auth('/two-factor/verify-totp', { code: totp(secret) }),
      429,
    );
    assert.equal(paused.body.code, 'TWO_FACTOR_PAUSED');
    assert.ok(paused.body.retryAfter > 0 && paused.body.retryAfter <= 30, paused.body.retryAfter);
    assert.equal(paused.headers['retry-after'], String(paused.body.retryAfter));
    // The pause is the user's, wherever the code comes from
    const elsewhere = new Browser();
    await expectStatus(elsewhere.signIn(owner), 200);
    await expectStatus(elsewhere.auth('/two-factor/verify-totp', { code: totp(secret) }), 429);

    // Once it's over, the same pending sign-in goes on
    await resetRateLimits();
    await expectStatus(browser.auth('/two-factor/verify-totp', { code: totp(secret) }), 200);
    await expectStatus(browser.me(), 200);
  });

  it("lets an Administrator reset someone's app, which signs them out and emails them", async function () {
    const { browser: editorBrowser } = await enrol(editor);
    await db.knex('users').where({ id: administrator.id }).update({ last_seen: null });
    const adminBrowser = new Browser();
    await expectStatus(adminBrowser.signIn(administrator), 200);

    // Not their own, and not the Owner's
    await expectStatus(
      adminBrowser.send('delete', `/ghost/api/admin/users/${administrator.id}/two_factor/`),
      403,
    );
    await expectStatus(
      adminBrowser.send('delete', `/ghost/api/admin/users/${owner.id}/two_factor/`),
      403,
    );
    // Nor can an Editor reset anyone's
    await expectStatus(
      editorBrowser.send('delete', `/ghost/api/admin/users/${administrator.id}/two_factor/`),
      403,
    );

    await expectStatus(
      adminBrowser.send('delete', `/ghost/api/admin/users/${editor.id}/two_factor/`),
      204,
    );
    assert.equal((await db.knex('user_two_factors').where({ user_id: editor.id })).length, 0);
    assert.equal((await sessionsOf(editor.id)).length, 0);
    await expectStatus(editorBrowser.me(), 403);
    mockManager.assert.sentEmail({
      to: editor.email,
      subject: /^Two-step verification was reset for /,
    });

    mockManager.mockLabsDisabled('staffAuthenticatorApp');
    await expectStatus(
      adminBrowser.send('delete', `/ghost/api/admin/users/${editor.id}/two_factor/`),
      404,
    );
  });

  it("shows the Owner and Administrators each user's two-step status when asked", async function () {
    await enrol(editor);
    await db.knex('users').where({ id: administrator.id }).update({ last_seen: null });
    const adminBrowser = new Browser();
    await expectStatus(adminBrowser.signIn(administrator), 200);
    const statusOf = (users: { id: string; two_factor_enabled?: boolean }[], id: string) =>
      users.find((user) => user.id === id)?.two_factor_enabled;

    const list = await expectStatus(
      adminBrowser.send('get', '/ghost/api/admin/users/?include=two_factor,roles&limit=all'),
      200,
    );
    assert.equal(statusOf(list.body.users, editor.id), true);
    assert.equal(statusOf(list.body.users, owner.id), false);
    const one = await expectStatus(
      adminBrowser.send('get', `/ghost/api/admin/users/${editor.id}/?include=two_factor`),
      200,
    );
    assert.equal(one.body.users[0].two_factor_enabled, true);
    assert.ok(Array.isArray(list.body.users[0].roles), 'other includes still load');

    // Only when asked for
    const plain = await expectStatus(adminBrowser.send('get', '/ghost/api/admin/users/'), 200);
    assert.equal('two_factor_enabled' in plain.body.users[0], false);

    // Not for an Editor
    await db.knex('users').where({ id: editor.id }).update({ last_seen: null });
    const editorBrowser = new Browser();
    const editorSignIn = await expectStatus(editorBrowser.signIn(editor), 200);
    assert.equal(editorSignIn.body.twoFactorRedirect, true);
    await db.knex('user_two_factors').del();
    await db.knex('users').where({ id: editor.id }).update({ last_seen: null });
    await expectStatus(editorBrowser.signIn(editor), 200);
    const asEditor = await expectStatus(
      editorBrowser.send('get', '/ghost/api/admin/users/?include=two_factor'),
      200,
    );
    assert.equal('two_factor_enabled' in asEditor.body.users[0], false);

    // Nor with the flag off
    mockManager.mockLabsDisabled('staffAuthenticatorApp');
    const off = await expectStatus(
      adminBrowser.send('get', '/ghost/api/admin/users/?include=two_factor'),
      200,
    );
    assert.equal('two_factor_enabled' in off.body.users[0], false);
  });

  describe('with two-step verification required', function () {
    beforeEach(function () {
      mockManager.mockSetting('require_two_factor', true);
    });

    it('holds a sign-in back until the user adds an app, after the email code', async function () {
      const browser = new Browser();
      const signIn = await expectStatus(browser.signIn(owner), 200);
      assert.deepEqual(signIn.body, EMAIL_CODE_STEP);
      const sent = mockManager.assert.sentEmail({ to: owner.email, subject: SIGN_IN_CODE });
      const code = SIGN_IN_CODE.exec(sent.subject)![1];

      const verified = await expectStatus(
        browser.auth('/device-verification/verify', { code }),
        200,
      );
      assert.deepEqual(verified.body, { status: true, twoFactorSetupRequired: true });
      const [held] = await sessionsOf(owner.id);
      assert.equal(held.verified, 0);
      await expectStatus(browser.me(), 403);
      // Only the setup endpoints take the session
      await expectStatus(
        browser.auth('/change-password', {
          currentPassword: owner.password,
          newPassword: owner.password,
        }),
        401,
      );
      // Nor another email code, which would let the session skip setup
      await expectStatus(browser.auth('/device-verification/send'), 401);
      mockManager.assert.sentEmailCount(1);
      assert.deepEqual((await expectStatus(browser.status(), 200)).body, {
        enabled: false,
        backupCodesRemaining: null,
        required: true,
        setupRequired: true,
      });

      const { secret } = (await expectStatus(browser.auth('/two-factor/setup'), 200)).body;
      await expectStatus(browser.auth('/two-factor/setup/verify', { code: totp(secret) }), 200);

      await expectStatus(browser.me(), 200);
      assert.equal((await sessionsOf(owner.id))[0].verified, 1);
      assert.equal(
        (await db.knex('verifications').where('identifier', 'like', 'two-factor-setup:%')).length,
        0,
      );
    });

    it('holds a trusted sign-in back without an email code', async function () {
      await db.knex('users').where({ id: owner.id }).update({ last_seen: null });
      const browser = new Browser();

      const signIn = await expectStatus(browser.signIn(owner), 200);
      assert.deepEqual(signIn.body, { twoFactorSetupRequired: true });
      mockManager.assert.sentEmailCount(0);
      await expectStatus(browser.me(), 403);
      // Waiting for setup isn't verification: the email-code step doesn't apply
      assert.equal((await sessionsOf(owner.id))[0].verified, 0);
    });

    it('lets staff with an app sign in as before', async function () {
      const { secret } = await enrol(owner);
      const browser = new Browser();
      const signIn = await expectStatus(browser.signIn(owner), 200);
      assert.equal(signIn.body.twoFactorRedirect, true);
      await expectStatus(browser.auth('/two-factor/verify-totp', { code: totp(secret) }), 200);
      await expectStatus(browser.me(), 200);
      assert.equal((await expectStatus(browser.status(), 200)).body.setupRequired, false);
    });

    it('signs a user without an app out on a password reset', async function () {
      const reset = await resetPassword(administrator);
      assert.equal(reset.headers['set-cookie'], undefined);
      assert.equal((await sessionsOf(administrator.id)).length, 0);
    });

    it('refuses to turn the app off', async function () {
      const { browser, secret } = await enrol(owner);
      const refused = await expectStatus(
        browser.auth('/two-factor/disable', { code: totp(secret) }),
        403,
      );
      assert.equal(refused.body.code, 'TWO_FACTOR_REQUIRED');
      assert.equal((await expectStatus(browser.status(), 200)).body.enabled, true);
    });

    it('refuses a held sign-in on the compatibility routes', async function () {
      await db.knex('users').where({ id: owner.id }).update({ last_seen: null });
      const response = await expectStatus(
        new Browser().send('post', '/ghost/api/admin/session/', {
          username: owner.email,
          password: owner.password,
        }),
        403,
      );
      assert.equal(
        response.body.errors[0].message,
        'This site requires two-step verification. Refresh Ghost Admin to set it up.',
      );
    });

    it('asks for nothing new with the flag off', async function () {
      mockManager.mockLabsDisabled('staffAuthenticatorApp');
      await db.knex('users').where({ id: owner.id }).update({ last_seen: null });
      const browser = new Browser();
      const signIn = await expectStatus(browser.signIn(owner), 200);
      assert.equal(signIn.body.twoFactorSetupRequired, undefined);
      await expectStatus(browser.me(), 200);
    });
  });
});
