import assert from 'node:assert/strict';
import sinon from 'sinon';
import request from 'supertest';
const {
  startGhost,
  fixtureManager,
  configUtils,
  mockManager,
  resetRateLimits,
} = require('../utils/e2e-framework');
const { getBetterAuth } = require('../../core/legacy-registry/better-auth');
const db = require('../../core/server/data/db');
const jobsService = require('../../core/server/services/jobs-service');
const stripe = require('../../core/server/services/stripe');
const sentry = require('../../core/shared/sentry');
const DataGenerator = require('../utils/fixtures/data-generator');
const models = require('../../core/server/models');
const security = require('@tryghost/security');
const settingsCache = require('../../core/shared/settings-cache');
const { passwordHashOf } = require('../utils/password-hash');

const isSQLite = ['sqlite3', 'better-sqlite3'].includes(db.knex.client.config.client);

const [owner, locked, inactive] = DataGenerator.Content.users;

// Native sign-in and the server-only helpers under ghostStaffLifecycle
describe.skipIf(isSQLite)('ghostStaffLifecycle under auth:engine better-auth', function () {
  const sandbox = sinon.createSandbox();
  const adminOrigin = 'http://localhost:2369';
  const host = new URL(adminOrigin).host;
  let app: Parameters<typeof request>[0];
  let mail: ReturnType<typeof mockManager.mockMail>;

  const signIn = (email: string, password: string) =>
    request(app)
      .post('/ghost/api/admin/auth/sign-in/email')
      .set('Host', host)
      .set('Origin', adminOrigin)
      .send({ email, password });

  const userRow = (id: string) => db.knex('users').where({ id }).first();
  const sessionCount = async (userId?: string) => {
    const query = db.knex('user_sessions');
    if (userId) {
      query.where({ user_id: userId });
    }
    const [{ count }] = await query.count({ count: '*' });
    return Number(count);
  };
  const api = () => getBetterAuth().api;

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
    // mockManager.restore() resets config, and the compatibility routes' origin check reads
    // the URL per request
    configUtils.set('url', `${adminOrigin}/`);
    await resetRateLimits();
    await db.knex('user_sessions').del();
    await db.knex('users').update({ status: 'active', last_seen: null });
    await db.knex('users').where({ id: locked.id }).update({ status: 'locked' });
    await db.knex('users').where({ id: inactive.id }).update({ status: 'inactive' });
    mail = mockManager.mockMail();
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

  describe('native sign-in', function () {
    it('signs in an active user and records last_seen', async function () {
      const response = await signIn(owner.email, owner.password).expect(200);

      assert.match([response.headers['set-cookie']].flat().join(), /ghost-admin-api-session=/);
      assert.equal(await sessionCount(owner.id), 1);
      const user = await userRow(owner.id);
      assert.equal(user.status, 'active');
      assert.ok(user.last_seen);
    });

    it('refuses a locked user whose password matches and emails a reset link', async function () {
      const response = await signIn(locked.email, locked.password).expect(401);

      assert.equal(response.body.code, 'PASSWORD_RESET_REQUIRED');
      assert.equal(await sessionCount(locked.id), 0);
      assert.equal((await userRow(locked.id)).status, 'locked');
      const sent = await mockManager.assert.sentEmailEventually({ to: locked.email });
      assert.match(sent.html, /\/ghost\/reset\//);
    });

    it('emails a locked user a reset link on a wrong password, with the generic error', async function () {
      const response = await signIn(locked.email, 'not-the-password').expect(401);

      assert.equal(response.body.code, 'INVALID_EMAIL_OR_PASSWORD');
      await mockManager.assert.sentEmailEventually({ to: locked.email });
    });

    it('refuses a suspended user whose password matches', async function () {
      const response = await signIn(inactive.email, inactive.password).expect(403);

      assert.equal(response.body.code, 'ACCOUNT_SUSPENDED');
      assert.equal(response.body.message, 'Your account was suspended.');
      assert.equal(await sessionCount(inactive.id), 0);
      mail.assertSentEmailCount(0);
    });

    it('answers an unknown email, a wrong password and a suspended user alike', async function () {
      const unknown = await signIn('nobody@example.com', owner.password).expect(401);
      const wrong = await signIn(owner.email, 'not-the-password').expect(401);
      const suspended = await signIn(inactive.email, 'not-the-password').expect(401);

      assert.equal(unknown.body.code, 'INVALID_EMAIL_OR_PASSWORD');
      assert.deepEqual(wrong.body, unknown.body);
      assert.deepEqual(suspended.body, unknown.body);
      assert.equal((await userRow(owner.id)).last_seen, null);
      mail.assertSentEmailCount(0);
    });

    it('looks nothing up for a cross-origin request', async function () {
      const response = await request(app)
        .post('/ghost/api/admin/auth/sign-in/email')
        .set('Host', host)
        .set('Origin', 'http://elsewhere.example')
        .send({ email: locked.email, password: locked.password })
        .expect(403);

      assert.equal(response.body.code, 'INVALID_ORIGIN');
      mail.assertSentEmailCount(0);
    });
  });

  describe('password reset', function () {
    const NEW_PASSWORD = 'Correct-Horse-Battery-9';

    const adminApi = (method: 'post' | 'put', path: string) =>
      request(app)[method](`/ghost/api/admin/${path}`).set('Host', host).set('Origin', adminOrigin);

    const resetWith = (token: string, newPassword = NEW_PASSWORD) =>
      adminApi('put', 'authentication/password_reset/').send({
        password_reset: [{ token, newPassword, ne2Password: newPassword }],
      });

    // The token in the emailed `<admin>/reset/<token>/` link
    async function emailedToken(to: string) {
      const sent = await mockManager.assert.sentEmailEventually({ to });
      const link = sent.html.match(/\/ghost\/reset\/([^/]+)\//);
      assert.ok(link, 'the email should contain a password reset link');
      return link[1] as string;
    }

    it('emails a Better Auth token from the native route', async function () {
      await request(app)
        .post('/ghost/api/admin/auth/request-password-reset')
        .set('Host', host)
        .set('Origin', adminOrigin)
        .send({ email: owner.email })
        .expect(200);

      const token = await emailedToken(owner.email);
      const row = await db
        .knex('verifications')
        .where({ identifier: `reset-password:${token}` })
        .first();
      assert.equal(row.value, owner.id);
      // As legacy links
      const hours = (new Date(row.expires_at).getTime() - Date.now()) / 3_600_000;
      assert.ok(hours > 23.9 && hours <= 24, `expires in ${hours} hours`);
    });

    it('resets a locked user through the compatibility route and ends their sessions', async function () {
      await db.knex('users').where({ id: locked.id }).update({ status: 'active' });
      await signIn(locked.email, locked.password).expect(200);
      await db.knex('users').where({ id: locked.id }).update({ status: 'locked' });
      await db.knex('sessions').insert({
        id: 'a'.repeat(24),
        session_id: 'legacy-session',
        user_id: locked.id,
        session_data: '{}',
        created_at: new Date(),
        updated_at: new Date(),
      });

      await adminApi('post', 'authentication/password_reset/')
        .send({ password_reset: [{ email: locked.email }] })
        .expect(200);
      const response = await resetWith(await emailedToken(locked.email)).expect(200);

      assert.deepEqual(response.body, { password_reset: [{ message: 'Password updated' }] });
      assert.equal((await userRow(locked.id)).status, 'active');
      // Only the session the reset signed this browser in with
      const sessions = await db.knex('user_sessions').where({ user_id: locked.id });
      assert.equal(sessions.length, 1);
      assert.equal(Boolean(sessions[0].verified), true);
      assert.equal(await db.knex('sessions').where({ user_id: locked.id }).first(), undefined);
      await signIn(locked.email, NEW_PASSWORD).expect(200);
    });

    it('answers an expired link with the legacy message', async function () {
      await adminApi('post', 'authentication/password_reset/')
        .send({ password_reset: [{ email: owner.email }] })
        .expect(200);
      const token = await emailedToken(owner.email);
      await db
        .knex('verifications')
        .where({ identifier: `reset-password:${token}` })
        .update({ expires_at: new Date(Date.now() - 1000) });

      const response = await resetWith(token).expect(400);

      assert.equal(response.body.errors[0].context, 'Password reset link expired.');
      await signIn(owner.email, owner.password).expect(200);
    });

    it('refuses a link sent to an address the user has since changed', async function () {
      await adminApi('post', 'authentication/password_reset/')
        .send({ password_reset: [{ email: owner.email }] })
        .expect(200);
      const token = await emailedToken(owner.email);

      await models.User.edit(
        { email: 'owner-moved@example.com' },
        { id: owner.id, context: { internal: true } },
      );
      try {
        const response = await resetWith(token).expect(400);

        assert.equal(response.body.errors[0].context, 'Password reset link has already been used.');
        await signIn('owner-moved@example.com', owner.password).expect(200);
      } finally {
        await db.knex('users').where({ id: owner.id }).update({ email: owner.email });
      }
    });

    it('still accepts a link issued before the switch to Better Auth', async function () {
      const user = await models.User.getByEmail(owner.email, { context: { internal: true } });
      const legacyToken = security.tokens.resetToken.generateHash({
        expires: Date.now() + 60_000,
        email: owner.email,
        dbHash: settingsCache.get('db_hash'),
        passwordHash: await passwordHashOf(user),
      });

      await resetWith(security.url.encodeBase64(legacyToken)).expect(200);

      await signIn(owner.email, NEW_PASSWORD).expect(200);
      // Puts the fixture password back for the tests after this one
      await models.User.changePassword(
        { newPassword: owner.password, user_id: owner.id },
        { context: { internal: true } },
      );
    });
  });

  describe('new staff', function () {
    const NEW_STAFF_PASSWORD = 'Staple-Lantern-Orbit-7';

    it('signs the Owner in natively right after setup', async function () {
      // A site is set up once its Owner is no longer inactive
      await db.knex('users').where({ id: owner.id }).update({ status: 'inactive' });

      try {
        await request(app)
          .post('/ghost/api/admin/authentication/setup/')
          .set('Host', host)
          .set('Origin', adminOrigin)
          .send({
            setup: [
              {
                name: 'Site Owner',
                email: owner.email,
                password: NEW_STAFF_PASSWORD,
                blogTitle: 'A New Site',
              },
            ],
          })
          .expect(201);

        await signIn(owner.email, NEW_STAFF_PASSWORD).expect(200);
      } finally {
        await models.User.changePassword(
          { newPassword: owner.password, user_id: owner.id },
          { context: { internal: true } },
        );
      }
    });

    it('signs in natively right after accepting an invitation', async function () {
      const invite = await models.Invite.add(
        {
          email: 'new-editor@example.com',
          role_id: DataGenerator.Content.roles[1].id,
          status: 'sent',
        },
        { context: { internal: true } },
      );

      await request(app)
        .post('/ghost/api/admin/authentication/invitation/')
        .set('Host', host)
        .set('Origin', adminOrigin)
        .send({
          invitation: [
            {
              token: security.url.encodeBase64(invite.get('token')),
              email: 'new-editor@example.com',
              name: 'New Editor',
              password: NEW_STAFF_PASSWORD,
            },
          ],
        })
        .expect(200);

      await signIn('new-editor@example.com', NEW_STAFF_PASSWORD).expect(200);
    });
  });

  describe('server-only helpers', function () {
    it('creates a verified session with its cookie', async function () {
      const { headers } = await api().createVerifiedSession({
        body: { userId: owner.id, origin: adminOrigin },
        returnHeaders: true,
      });

      const session = await db.knex('user_sessions').where({ user_id: owner.id }).first();
      assert.equal(Boolean(session.verified), true);
      assert.equal(session.origin, adminOrigin);
      assert.match(headers.get('set-cookie') ?? '', /ghost-admin-api-session=/);
      assert.ok((await userRow(owner.id)).last_seen);
    });

    it('refuses a verified session for a suspended user', async function () {
      await assert.rejects(
        api().createVerifiedSession({ body: { userId: inactive.id, origin: adminOrigin } }),
        (err: { body?: { code?: string } }) => err.body?.code === 'ACCOUNT_SUSPENDED',
      );
      assert.equal(await sessionCount(inactive.id), 0);
    });

    it('revokes one user’s sessions, then every session', async function () {
      const admin = DataGenerator.Content.users[3];
      await signIn(owner.email, owner.password).expect(200);
      await signIn(admin.email, admin.password).expect(200);

      await api().revokeUserSessions({ body: { userId: owner.id } });
      assert.equal(await sessionCount(owner.id), 0);
      assert.equal(await sessionCount(admin.id), 1);

      await api().revokeAllSessions();
      assert.equal(await sessionCount(), 0);
    });
  });
});
