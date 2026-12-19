const {
  agentProvider,
  fixtureManager,
  matchers,
  configUtils,
  resetRateLimits,
} = require('../../utils/e2e-framework');
const { mockMail, restore, assert: mailAssert } = require('../../utils/e2e-framework-mock-manager');
const models = require('../../../core/server/models');
const db = require('../../../core/server/data/db');
const { passwordHashOf } = require('../../utils/password-hash');
const mailService = require('../../../core/server/lib/mail');
const auth = require('../../../core/server/auth');
const logging = require('@tryghost/logging');
const security = require('@tryghost/security');
const settingsCache = require('../../../core/shared/settings-cache');
const moment = require('moment');
const assert = require('node:assert/strict');
const sinon = require('sinon');
const { anyErrorId } = matchers;

describe('Authentication API', function () {
  let agent;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users');
    await agent.loginAsOwner();
  });

  describe('generateResetToken', function () {
    beforeEach(async function () {
      await resetRateLimits();
    });

    afterEach(function () {
      restore();
    });

    it('Cannot generate reset token without required info', async function () {
      await agent
        .post('authentication/password_reset')
        .expectStatus(400)
        .matchBodySnapshot({
          errors: [
            {
              id: anyErrorId,
            },
          ],
        });
    });

    const RESET_MESSAGE = 'Check your email for further instructions.';

    function stubSendMail(behaviour = (stub) => stub.resolves({})) {
      const transport = Object.getPrototypeOf(new mailService.GhostMailer().transport);
      return behaviour(sinon.stub(transport, 'sendMail'));
    }

    async function waitUntil(condition, { timeout = 5000, interval = 20 } = {}) {
      const deadline = Date.now() + timeout;
      while (!condition()) {
        if (Date.now() > deadline) {
          assert.fail('Condition not met in time');
        }
        await new Promise((resolve) => {
          setTimeout(resolve, interval);
        });
      }
    }

    // The email is sent after the response: wait for the lookup that decides
    // whether to send one, and check it decided not to
    async function assertNoResetEmail(generateToken, sendResetNotification, errorType) {
      await waitUntil(() => generateToken.called);
      await assert.rejects(
        generateToken.firstCall.returnValue,
        (err) => err.errorType === errorType,
      );
      await new Promise((resolve) => {
        setImmediate(resolve);
      });
      sinon.assert.notCalled(sendResetNotification);
    }

    async function requestReset(email) {
      const { body } = await agent
        .post('authentication/password_reset')
        .body({ password_reset: [{ email }] })
        .expectStatus(200);

      return body;
    }

    it('Sends a reset email to an existing user', async function () {
      const sendMail = stubSendMail();
      const owner = fixtureManager.get('users', 0);

      const body = await requestReset(owner.email);

      assert.equal(body.password_reset[0].message, RESET_MESSAGE);
      await waitUntil(() => sendMail.calledOnce);
      assert.equal(sendMail.firstCall.args[0].to, owner.email);
    });

    it('Responds before the reset email is sent', async function () {
      let finishSending;
      const sendMail = stubSendMail((stub) =>
        stub.returns(
          new Promise((resolve) => {
            finishSending = resolve;
          }),
        ),
      );
      const owner = fixtureManager.get('users', 0);

      const body = await requestReset(owner.email);

      assert.equal(body.password_reset[0].message, RESET_MESSAGE);
      await waitUntil(() => sendMail.calledOnce);
      finishSending({});
    });

    it('Responds the same for an unknown email without sending an email', async function () {
      const generateToken = sinon.spy(auth.passwordreset, 'generateToken');
      const sendResetNotification = sinon.spy(auth.passwordreset, 'sendResetNotification');

      const body = await requestReset('nobody-here@example.com');

      assert.equal(body.password_reset[0].message, RESET_MESSAGE);
      await assertNoResetEmail(generateToken, sendResetNotification, 'NotFoundError');
    });

    it('Responds the same for a suspended user without sending an email', async function () {
      const generateToken = sinon.spy(auth.passwordreset, 'generateToken');
      const sendResetNotification = sinon.spy(auth.passwordreset, 'sendResetNotification');
      const suspendedUser = await fixtureManager.get('users', 1);

      await models.User.edit(
        { status: 'inactive' },
        { id: suspendedUser.id, context: { internal: true } },
      );

      try {
        const body = await requestReset(suspendedUser.email);

        assert.equal(body.password_reset[0].message, RESET_MESSAGE);
        await assertNoResetEmail(generateToken, sendResetNotification, 'NoPermissionError');
      } finally {
        await models.User.edit(
          { status: 'active' },
          { id: suspendedUser.id, context: { internal: true } },
        );
      }
    });

    it('Logs the mail error when the reset email cannot be sent', async function () {
      const owner = fixtureManager.get('users', 0);
      stubSendMail((stub) => stub.rejects(new Error('connect ECONNREFUSED 127.0.0.1:587')));
      const loggingError = sinon.stub(logging, 'error');

      const body = await requestReset(owner.email);

      assert.equal(body.password_reset[0].message, RESET_MESSAGE);
      await waitUntil(() =>
        loggingError.getCalls().some((call) => call.args[0]?.errorType === 'EmailError'),
      );
    });
  });

  describe('resetPassword', function () {
    beforeEach(function () {
      mockMail();
    });

    afterEach(function () {
      configUtils.set('security:staffDeviceVerification', false);
      restore();
    });

    it('creates a verified session after password reset', async function () {
      // Enable 2FA for this test
      configUtils.set('security:staffDeviceVerification', true);

      const ownerUser = await fixtureManager.get('users', 0);
      const newPassword = 'thisissupersafe';

      // Generate a valid reset token manually (simulating the email link)
      const dbHash = settingsCache.get('db_hash');
      const user = await models.User.getByEmail(ownerUser.email, { context: { internal: true } });
      const resetToken = security.tokens.resetToken.generateHash({
        expires: moment().add(1, 'days').valueOf(),
        email: ownerUser.email,
        dbHash,
        passwordHash: await passwordHashOf(user),
      });
      const encodedToken = security.url.encodeBase64(resetToken);

      // Reset should start from an unauthenticated session.
      agent.clearCookies();

      // Reset the password and verify response mode
      await agent
        .put('authentication/password_reset')
        .body({
          password_reset: [
            {
              token: encodedToken,
              newPassword,
              ne2Password: newPassword,
            },
          ],
        })
        .expectStatus(200)
        .matchBodySnapshot({
          password_reset: [
            {
              message: 'Password updated',
            },
          ],
        });

      // Verify we can access protected resources (session is verified)
      await agent.get('/users/me/').expectStatus(200);
    });

    it("clears this IP's sign-in block and records the IP on the new session", async function () {
      const globalRetries = configUtils.config.get('spam').global_block.freeRetries;
      // Leave room for every request here, so only the userLogin limit blocks
      configUtils.set('spam:global_block:freeRetries', 100);
      await resetRateLimits();
      try {
        const ownerUser = fixtureManager.get('users', 0);
        const newPassword = 'thisissupersafe-unblocked';
        const signIn = (password) =>
          agent
            .post('session/')
            .body({ grant_type: 'password', username: ownerUser.email, password });

        agent.clearCookies();
        // +1 because this is a retry count: one request plus the retries, then blocked
        const attempts = configUtils.config.get('spam').user_login.freeRetries + 1;
        for (let i = 0; i < attempts; i++) {
          await signIn('wrong-password');
        }
        await signIn(newPassword).expectStatus(429);

        const user = await models.User.getByEmail(ownerUser.email, { context: { internal: true } });
        const resetToken = security.tokens.resetToken.generateHash({
          expires: moment().add(1, 'days').valueOf(),
          email: ownerUser.email,
          dbHash: settingsCache.get('db_hash'),
          passwordHash: await passwordHashOf(user),
        });

        const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';
        const earlierSessions = isBetterAuth
          ? await db.knex('user_sessions').pluck('id')
          : await db.knex('sessions').pluck('session_id');

        // An ?ip= the client sends must not choose the IP
        await agent
          .put('authentication/password_reset/?ip=203.0.113.7')
          .header('User-Agent', 'Reset Browser/1.0')
          .body({
            password_reset: [
              {
                token: security.url.encodeBase64(resetToken),
                newPassword,
                ne2Password: newPassword,
              },
            ],
          })
          .expectStatus(200);

        if (isBetterAuth) {
          const [resetSession] = await db
            .knex('user_sessions')
            .where({ user_id: user.id })
            .whereNotIn('id', earlierSessions);
          assert.match(resetSession.ip_address, /127\.0\.0\.1|::1/);
          assert.equal(resetSession.user_agent, 'Reset Browser/1.0');
        } else {
          const [resetSession] = await db
            .knex('sessions')
            .where({ user_id: user.id })
            .whereNotIn('session_id', earlierSessions);
          assert.match(JSON.parse(resetSession.session_data).ip, /127\.0\.0\.1|::1/);
        }

        agent.clearCookies();
        await signIn(newPassword).expectStatus(201);
      } finally {
        configUtils.set('spam:global_block:freeRetries', globalRetries);
        await resetRateLimits();
      }
    });

    it("clears the email's sign-in block, run up from other IPs", async function () {
      const emailRetries = configUtils.config.get('spam').user_login_email.freeRetries;
      configUtils.set('spam:user_login_email:freeRetries', 2);
      await resetRateLimits();
      try {
        const ownerUser = fixtureManager.get('users', 0);
        const newPassword = 'Quilted-Harbour-Lantern-58';
        // Each from a new IP, so only the per-email count blocks
        const signIn = (ip, password) =>
          agent
            .post('session/', { headers: { 'x-forwarded-for': ip } })
            .body({ grant_type: 'password', username: ownerUser.email, password });

        agent.clearCookies();
        for (let i = 0; i < 3; i++) {
          await signIn(`192.0.2.${i + 1}`, 'wrong-password').expectStatus(422);
        }
        await signIn('192.0.2.10', newPassword).expectStatus(429);

        const user = await models.User.getByEmail(ownerUser.email, { context: { internal: true } });
        const resetToken = security.tokens.resetToken.generateHash({
          expires: moment().add(1, 'days').valueOf(),
          email: ownerUser.email,
          dbHash: settingsCache.get('db_hash'),
          passwordHash: await passwordHashOf(user),
        });

        await agent
          .put('authentication/password_reset')
          .body({
            password_reset: [
              {
                token: security.url.encodeBase64(resetToken),
                newPassword,
                ne2Password: newPassword,
              },
            ],
          })
          .expectStatus(200);

        // Straight after the reset responds, from yet another IP
        agent.clearCookies();
        await signIn('192.0.2.20', newPassword).expectStatus(201);
      } finally {
        configUtils.set('spam:user_login_email:freeRetries', emailRetries);
        await resetRateLimits();
      }
    });

    describe('staff account status', function () {
      let user;

      beforeEach(async function () {
        agent = await agentProvider.getAdminAPIAgent();
        await fixtureManager.init('users');
        const staffUser = fixtureManager.get('users', 1);
        user = await models.User.getByEmail(staffUser.email, { context: { internal: true } });
      });

      async function requestResetToken() {
        await agent
          .post('authentication/password_reset')
          .body({ password_reset: [{ email: user.get('email') }] })
          .expectStatus(200);

        // The reset email is sent after the response
        const email = await mailAssert.sentEmailEventually({ subject: 'Reset Password' });
        const resetLink = email.text.match(/\/reset\/([^/]+)\//);
        assert.ok(resetLink, 'the email should contain a password reset link');
        return resetLink[1];
      }

      it('allows a locked user to request and redeem a password reset', async function () {
        await user.lock({ context: { internal: true } });
        const token = await requestResetToken();
        const newPassword = 'thisissupersafe-after-reset';

        await agent
          .put('authentication/password_reset')
          .body({
            password_reset: [{ token, newPassword, ne2Password: newPassword }],
          })
          .expectStatus(200);

        const updatedUser = await models.User.getByEmail(user.get('email'), {
          context: { internal: true },
        });
        assert.equal(updatedUser.get('status'), 'active');
        assert.equal(
          await security.password.compare(newPassword, await passwordHashOf(updatedUser)),
          true,
        );

        const { body } = await agent.get('/users/me/').expectStatus(200);
        assert.equal(body.users[0].id, user.id);
      });

      it('rejects a reset token issued before the user was suspended', async function () {
        const token = await requestResetToken();
        const originalPassword = await passwordHashOf(user);
        await models.User.edit(
          { status: 'inactive' },
          { id: user.id, context: { internal: true } },
        );
        const newPassword = 'thisissupersafe-after-reset';

        const { body } = await agent
          .put('authentication/password_reset')
          .body({
            password_reset: [{ token, newPassword, ne2Password: newPassword }],
          })
          .expectStatus(403);
        assert.equal(body.errors[0].type, 'NoPermissionError');
        assert.equal(body.errors[0].message, 'This account has been suspended.');

        const suspendedUser = await models.User.getByEmail(user.get('email'), {
          context: { internal: true },
        });
        assert.equal(suspendedUser.get('status'), 'inactive');
        assert.equal(await passwordHashOf(suspendedUser), originalPassword);
        await agent.get('/users/me/').expectStatus(403);
      });
    });
  });
});
