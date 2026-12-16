import assert from 'node:assert/strict';
import { makeSignature } from 'better-auth/crypto';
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

const [owner, locked, inactive] = DataGenerator.Content.users;

// POST and DELETE /session as compatibility controllers over Better Auth
describe.skipIf(isSQLite)('Admin API /session under auth:engine better-auth', function () {
  const sandbox = sinon.createSandbox();
  const adminOrigin = 'http://localhost:2369';
  const host = new URL(adminOrigin).host;
  let app: Parameters<typeof request>[0];

  const signIn = (username: string, password: string, origin = adminOrigin) =>
    request(app)
      .post('/ghost/api/admin/session/')
      .set('Host', host)
      .set('Origin', origin)
      .send({ username, password });

  const cookieOf = (response: request.Response) =>
    [response.headers['set-cookie']].flat().map((c: string) => c.split(';')[0]);

  const me = (cookie: string[]) =>
    request(app)
      .get('/ghost/api/admin/users/me/')
      .set('Host', host)
      .set('Origin', adminOrigin)
      .set('Cookie', cookie);

  const sessions = (userId: string) => db.knex('user_sessions').where({ user_id: userId });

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
    // mockManager.restore() resets config, and the origin check reads the URL per request
    configUtils.set('url', `${adminOrigin}/`);
    configUtils.set('security:staffDeviceVerification', false);
    await resetRateLimits();
    await db.knex('user_sessions').del();
    await db.knex('users').update({ status: 'active' });
    await db.knex('users').where({ id: locked.id }).update({ status: 'locked' });
    await db.knex('users').where({ id: inactive.id }).update({ status: 'inactive' });
    mockManager.mockMail();
  });

  afterEach(function () {
    mockManager.restore();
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

  it('signs in with a verified session pinned to the admin origin, then signs out', async function () {
    const response = await signIn(owner.email, owner.password).expect(201);
    const cookie = cookieOf(response);

    assert.deepEqual(cookie.length, 1);
    assert.match(cookie[0], /^ghost-admin-api-session=/);
    const [session] = await sessions(owner.id);
    assert.equal(Boolean(session.verified), true);
    assert.equal(session.origin, adminOrigin);
    await me(cookie).expect(200);

    const signOut = await request(app)
      .delete('/ghost/api/admin/session/')
      .set('Host', host)
      .set('Origin', adminOrigin)
      .set('Cookie', cookie)
      .expect(204);

    assert.match(cookieOf(signOut)[0], /^ghost-admin-api-session=$/);
    assert.equal((await sessions(owner.id)).length, 0);
    await me(cookie).expect(403);
  });

  it('asks for a code and leaves the session unverified when device verification is on', async function () {
    configUtils.set('security:staffDeviceVerification', true);
    await db.knex('users').where({ id: owner.id }).update({ last_seen: new Date() });

    const response = await signIn(owner.email, owner.password).expect(403);

    const [error] = response.body.errors;
    assert.equal(error.type, 'Needs2FAError');
    assert.equal(error.code, '2FA_NEW_DEVICE_DETECTED');
    assert.equal(error.message, 'User must verify session to login.');
    await mockManager.assert.sentEmailEventually({
      to: owner.email,
      subject: /^\d{6} is your Ghost sign in verification code$/,
    });
    const [session] = await sessions(owner.id);
    assert.equal(Boolean(session.verified), false);
    assert.match(cookieOf(response).join(), /ghost-admin-api-session=/);
    await me(cookieOf(response)).expect(403);
  });

  const assertIncorrectCredentials = (response: request.Response) => {
    const [error] = response.body.errors;
    assert.equal(error.type, 'ValidationError');
    assert.equal(
      error.message,
      'Your email or password is incorrect. If you were asked to reset your password, check your email for a link.',
    );
    assert.equal(error.code, null);
  };

  it('reports a wrong password with the generic error', async function () {
    assertIncorrectCredentials(await signIn(owner.email, 'not-the-password').expect(422));
  });

  it('reports an unknown email with the generic error', async function () {
    assertIncorrectCredentials(await signIn('nobody@example.com', owner.password).expect(422));
  });

  it('reports a wrong password on a suspended user with the generic error', async function () {
    assertIncorrectCredentials(await signIn(inactive.email, 'not-the-password').expect(422));
  });

  it('reports a suspended user only after a matching password', async function () {
    const response = await signIn(inactive.email, inactive.password).expect(403);

    assert.equal(response.body.errors[0].message, 'Your account was suspended.');
    assert.equal((await sessions(inactive.id)).length, 0);
  });

  it('emails a locked user on a wrong password without saying so', async function () {
    assertIncorrectCredentials(await signIn(locked.email, 'not-the-password').expect(422));

    await mockManager.assert.sentEmailEventually({ to: locked.email });
    assert.equal((await sessions(locked.id)).length, 0);
  });

  it('reports a locked user only after a matching password', async function () {
    const response = await signIn(locked.email, locked.password).expect(401);

    assert.equal(response.body.errors[0].type, 'PasswordResetRequiredError');
    assert.equal((await sessions(locked.id)).length, 0);
  });

  it('refuses a missing password', async function () {
    const response = await request(app)
      .post('/ghost/api/admin/session/')
      .set('Host', host)
      .set('Origin', adminOrigin)
      .send({ username: owner.email })
      .expect(401);

    assert.equal(response.body.errors[0].message, 'Access Denied.');
  });

  describe('signing out with a repeated session cookie', function () {
    const signOut = (cookie: string[], origin = adminOrigin) =>
      request(app)
        .delete('/ghost/api/admin/session/')
        .set('Host', host)
        .set('Origin', origin)
        .set('Cookie', cookie.join('; '));

    // A copy another host set on a parent domain: signed under another secret
    const tossed = async () =>
      `ghost-admin-api-session=${encodeURIComponent(`theirs.${await makeSignature('theirs', 'b'.repeat(64))}`)}`;

    const signedIn = async () => cookieOf(await signIn(owner.email, owner.password).expect(201))[0];

    for (const order of ['before', 'after'] as const) {
      it(`revokes the real session when a tossed copy comes ${order} it`, async function () {
        const real = await signedIn();
        const other = await tossed();

        await signOut(order === 'before' ? [other, real] : [real, other]).expect(204);

        await me([real]).expect(403);
        assert.equal((await sessions(owner.id)).length, 0);
      });
    }

    it('revokes every live copy, leaving other sessions alone', async function () {
      const [first, second, unrelated] = [await signedIn(), await signedIn(), await signedIn()];

      await signOut([first, second]).expect(204);

      await me([first]).expect(403);
      await me([second]).expect(403);
      await me([unrelated]).expect(200);
    });

    it('revokes nothing from another origin', async function () {
      const [first, second] = [await signedIn(), await signedIn()];

      await signOut([first, second], 'http://elsewhere.example').expect(400);

      assert.equal((await sessions(owner.id)).length, 2);
    });
  });

  it('refuses a cross-origin sign-in', async function () {
    const response = await signIn(owner.email, owner.password, 'http://elsewhere.example').expect(
      400,
    );

    assert.match(response.body.errors[0].message, /incorrect origin/);
    assert.equal((await sessions(owner.id)).length, 0);
  });
});
