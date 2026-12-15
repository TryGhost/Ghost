import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as security from '@tryghost/security';
import { knex } from '../../../core/server/data/db';
import config from '../../../core/shared/config';
import urlUtils from '../../../core/shared/url-utils';
import { createAuth } from '../../../shared/better-auth/create-auth';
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

/** RFC 6238 with the authenticator-app defaults (SHA-1, 6 digits, 30 seconds). */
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

/**
 * Spike (P-PLA-407, sign-in UI): authenticator apps beside the email code,
 * through Better Auth's handler, as the Admin client calls it.
 */
describe.skipIf(isSQLite)('Staff authenticator apps (spike)', function () {
  const [owner, admin] = testUtils.DataGenerator.Content.users;
  const origin = urlUtils.getAdminOrigin();
  const url = (path: string) => `${origin}${urlUtils.getSubdir()}/ghost/api/admin/auth${path}`;

  let enabled = true;
  let deviceVerification = true;
  let codesSent: string[] = [];

  beforeAll(testUtils.teardownDb);
  beforeAll(testUtils.setup('users:roles'));

  beforeEach(async function () {
    enabled = true;
    deviceVerification = true;
    codesSent = [];
    await knex('user_sessions').del();
    await knex('user_two_factors').del();
    await knex('verifications').del();
    // Not a first login, so device verification asks for a code
    await knex('users').update({ last_seen: new Date() });
  });

  const auth = () =>
    createAuth({
      db: knex,
      secret: 'a'.repeat(64),
      sessionMaxAgeMs: config.get('admin:sessionMaxAgeMs'),
      urlUtils,
      password: security.password,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      limiters,
      sendPasswordResetEmail: async () => {},
      isStaffDeviceVerificationEnabled: () => deviceVerification,
      isEmailMfaRequired: () => false,
      sendDeviceVerificationCode: async ({ code }) => {
        codesSent.push(code);
      },
      getRequestOrigin: (headers) =>
        legacySession.getOriginOfRequest({ headers: Object.fromEntries(headers) } as never),
      apps: false,
      ...coreAuthDeps,
      staffTwoFactor: { isEnabled: () => enabled, getIssuer: () => 'Ghost' },
    });

  /** A browser's cookie jar for the admin origin */
  class Browser {
    jar = new Map<string, string>();
    private readonly instance = auth();

    async post(path: string, body: unknown) {
      const response = await this.instance.handler(
        new Request(url(path), {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin, cookie: this.cookie() },
          body: JSON.stringify(body),
        }),
      );
      for (const header of response.headers.getSetCookie()) {
        const [pair, ...attributes] = header.split(';');
        const [name, value] = pair.split('=');
        const expired = attributes.some((a) => /max-age=0\b/i.test(a.trim())) || value === '';
        if (expired) {
          this.jar.delete(name);
        } else {
          this.jar.set(name, value);
        }
      }
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null, response };
    }

    cookie() {
      return [...this.jar].map(([name, value]) => `${name}=${value}`).join('; ');
    }
  }

  /** Enrols an authenticator app, as the profile screen would; returns its secret and backup codes */
  async function enrol(user: { email: string; password: string }) {
    deviceVerification = false;
    const browser = new Browser();
    assert.equal((await browser.post('/sign-in/email', user)).status, 200);
    const enrolment = await browser.post('/two-factor/enable', { password: user.password });
    assert.equal(enrolment.status, 200, JSON.stringify(enrolment.body));
    const secret = new URL(enrolment.body.totpURI).searchParams.get('secret')!;
    const confirmed = await browser.post('/two-factor/verify-totp', { code: totp(secret) });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    await knex('user_sessions').del();
    deviceVerification = true;
    return { secret, backupCodes: enrolment.body.backupCodes as string[] };
  }

  const sessionRow = async (userId: string) =>
    knex('user_sessions').where({ user_id: userId }).first();

  it('asks a user with an app for its code instead of emailing one', async function () {
    await enrol(owner);
    const browser = new Browser();

    const signIn = await browser.post('/sign-in/email', owner);

    assert.equal(signIn.status, 200);
    assert.deepEqual(signIn.body, { twoFactorRedirect: true, twoFactorMethods: ['totp'] });
    assert.deepEqual(codesSent, []);
    assert.equal(await sessionRow(owner.id), undefined);
    // Ghost's names and path, so the pending sign-in never reaches the frontend
    const pending = signIn.response.headers
      .getSetCookie()
      .find((c) => c.startsWith('ghost-admin-two-factor='));
    assert.ok(pending, 'pending two-factor cookie');
    assert.match(pending!, /Path=\/ghost/);
  });

  it('signs in with the app code to a verified session, trusting the device on request', async function () {
    const { secret } = await enrol(owner);
    const browser = new Browser();
    await browser.post('/sign-in/email', owner);

    const wrong = await browser.post('/two-factor/verify-totp', { code: '000000' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.code, 'INVALID_CODE');

    const right = await browser.post('/two-factor/verify-totp', {
      code: totp(secret),
      trustDevice: true,
    });
    assert.equal(right.status, 200, JSON.stringify(right.body));
    assert.equal(right.body.token, undefined, 'the token stays in the cookie');
    const row = await sessionRow(owner.id);
    assert.equal(Boolean(row.verified), true);
    assert.ok(browser.jar.has('ghost-admin-totp-trust'));
    // Ghost's own device trust too, so the email code doesn't follow on this device
    assert.ok(browser.jar.has('ghost-admin-device'));

    // Next time on this device: straight in, verified, no code of either kind
    await browser.post('/sign-out', {});
    await knex('user_sessions').del();
    const again = await browser.post('/sign-in/email', owner);
    assert.equal(again.status, 200);
    assert.equal(again.body.twoFactorRedirect, undefined);
    assert.equal(Boolean((await sessionRow(owner.id)).verified), true);
    assert.deepEqual(codesSent, []);
  });

  it('takes each backup code once', async function () {
    const { backupCodes } = await enrol(owner);

    const first = new Browser();
    await first.post('/sign-in/email', owner);
    const used = await first.post('/two-factor/verify-backup-code', { code: backupCodes[0] });
    assert.equal(used.status, 200, JSON.stringify(used.body));
    assert.equal(Boolean((await sessionRow(owner.id)).verified), true);

    const second = new Browser();
    await second.post('/sign-in/email', owner);
    const reused = await second.post('/two-factor/verify-backup-code', { code: backupCodes[0] });
    assert.equal(reused.status, 401);
    assert.equal(reused.body.code, 'INVALID_BACKUP_CODE');
  });

  it('keeps the email code for a user without an app, as an error the client maps', async function () {
    const browser = new Browser();
    const signIn = await browser.post('/sign-in/email', admin);

    // Not twoFactorRedirect: the native client turns this 403 into one (see signin-ui-spike.md)
    assert.equal(signIn.status, 403);
    assert.equal(signIn.body.code, '2FA_NEW_DEVICE_DETECTED');
    assert.equal(codesSent.length, 1);
    // The unverified session's cookie arrives with the error, so the code can be verified
    assert.ok(browser.jar.has('ghost-admin-api-session'));
    const verified = await browser.post('/device-verification/verify', { code: codesSent[0] });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
  });

  it('stops asking for the app when the flag goes off', async function () {
    const { secret } = await enrol(owner);
    enabled = false;
    const browser = new Browser();

    const signIn = await browser.post('/sign-in/email', owner);
    assert.equal(signIn.status, 403);
    assert.equal(signIn.body.code, '2FA_NEW_DEVICE_DETECTED');
    const totpStep = await browser.post('/two-factor/verify-totp', { code: totp(secret) });
    assert.equal(totpStep.status, 404);
  });
});
