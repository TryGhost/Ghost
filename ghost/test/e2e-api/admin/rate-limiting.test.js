const assert = require('node:assert/strict');
const supertest = require('supertest');
const {
  agentProvider,
  fixtureManager,
  matchers: { anyContentVersion, anyEtag },
  dbUtils,
  configUtils,
  resetRateLimits,
} = require('../../utils/e2e-framework');
const { mockMail, restore } = require('../../utils/e2e-framework-mock-manager');

describe('Sessions API', function () {
  let agent;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init();
  });

  it('Is rate limited to protect against brute forcing a users password', async function () {
    await dbUtils.truncate('rate_limits');
    // +1 because this is a retry count, so we have one request + the retries, then blocked
    const userLoginRateLimit = configUtils.config.get('spam').user_login.freeRetries + 1;

    for (let i = 0; i < userLoginRateLimit; i++) {
      await agent.post('session/').body({
        grant_type: 'password',
        username: 'user@domain.tld',
        password: 'parseword',
      });
    }

    await agent
      .post('session/')
      .body({
        grant_type: 'password',
        username: 'user@domain.tld',
        password: 'parseword',
      })
      .expectStatus(429)
      .matchHeaderSnapshot({
        'content-version': anyContentVersion,
        etag: anyEtag,
      });
  });

  it('Is rate limited to protect against brute forcing whether a user exists', async function () {
    await dbUtils.truncate('rate_limits');
    // +1 because this is a retry count, so we have one request + the retries, then blocked
    const userLoginRateLimit = configUtils.config.get('spam').user_login.freeRetries + 1;

    for (let i = 0; i < userLoginRateLimit; i++) {
      await agent.post('session/').body({
        grant_type: 'password',
        username: `user+${i}@domain.tld`,
        password: `parseword`,
      });
    }

    await agent
      .post('session/')
      .body({
        grant_type: 'password',
        username: 'user@domain.tld',
        password: 'parseword',
      })
      .expectStatus(429)
      .matchHeaderSnapshot({
        'content-version': anyContentVersion,
        etag: anyEtag,
      });
  });

  it('Shares the global login limit across spellings of the session path', async function () {
    const spam = configUtils.config.get('spam');
    const globalRetries = spam.global_block.freeRetries;
    const loginRetries = spam.user_login.freeRetries;

    // The test agent always appends a trailing slash, so send raw requests
    const login = (path) =>
      supertest(agent.app).post(`/ghost/api/admin/${path}`).set(agent.defaults.headers).send({
        grant_type: 'password',
        username: 'user@domain.tld',
        password: 'parseword',
      });

    try {
      configUtils.set('spam:global_block:freeRetries', 3);
      configUtils.set('spam:user_login:freeRetries', 100);
      await resetRateLimits();

      // An unknown email fails like a wrong password, so sign-in can't enumerate staff
      for (const path of ['session', 'session/', 'SESSION', 'Session/']) {
        assert.equal((await login(path)).status, 422);
      }

      assert.equal((await login('session')).status, 429);
    } finally {
      configUtils.set('spam:global_block:freeRetries', globalRetries);
      configUtils.set('spam:user_login:freeRetries', loginRetries);
      await resetRateLimits();
    }
  });

  it('Does not count correct passwords that still need device verification', async function () {
    const spam = configUtils.config.get('spam');
    const globalRetries = spam.global_block.freeRetries;
    const loginRetries = spam.user_login.freeRetries;
    const owner = await fixtureManager.get('users', 0);

    const login = (password) => {
      // A fresh browser each time, so every correct sign-in needs a code
      agent.clearCookies();
      return agent.post('session/').body({
        grant_type: 'password',
        username: owner.email,
        password,
      });
    };

    try {
      configUtils.set('security:staffDeviceVerification', true);
      configUtils.set('spam:global_block:freeRetries', 100);
      configUtils.set('spam:user_login:freeRetries', 1);
      await resetRateLimits();
      mockMail();

      // One more than the login limit allows
      for (let i = 0; i < 3; i++) {
        const { body } = await login(owner.password).expectStatus(403);
        assert.equal(body.errors[0].code, '2FA_NEW_DEVICE_DETECTED');
      }

      await login('parseword').expectStatus(422);
      await login('parseword').expectStatus(422);
      await login('parseword').expectStatus(429);
    } finally {
      restore();
      configUtils.set('security:staffDeviceVerification', false);
      configUtils.set('spam:global_block:freeRetries', globalRetries);
      configUtils.set('spam:user_login:freeRetries', loginRetries);
      await resetRateLimits();
    }
  });

  it('Limits sign-in attempts on one email across IP addresses', async function () {
    const emailRetries = configUtils.config.get('spam').user_login_email.freeRetries;
    const owner = await fixtureManager.get('users', 0);

    // Each attempt from a new IP, so only the per-email count can see them all
    const login = (ip, username) =>
      agent
        .post('session/', { headers: { 'x-forwarded-for': ip } })
        .body({ grant_type: 'password', username, password: '[REDACTED:password]' });

    try {
      configUtils.set('spam:user_login_email:freeRetries', 2);
      await resetRateLimits();

      for (let i = 0; i < 3; i++) {
        await login(`192.0.2.${i + 1}`, owner.email).expectStatus(422);
      }
      await login('192.0.2.10', owner.email.toUpperCase()).expectStatus(429);

      // Another email from the same new IP keeps its own count
      await login('192.0.2.11', 'someone-else@example.com').expectStatus(422);
    } finally {
      configUtils.set('spam:user_login_email:freeRetries', emailRetries);
      await resetRateLimits();
    }
  });
});
