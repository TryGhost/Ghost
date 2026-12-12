// # Frontend Route tests
// As it stands, these tests depend on the database, and as such are integration tests.
// Mocking out the models to not touch the DB would turn these into unit tests, and should probably be done in future,
// But then again testing real code, rather than mock code, might be more useful...

const assert = require('node:assert/strict');
const { assertExists } = require('../utils/assertions');
const path = require('path');
const fs = require('fs');

const supertest = require('supertest');
const testUtils = require('../utils');
const configUtils = require('../utils/config-utils');
const urlUtils = require('../utils/url-utils');
const adminUtils = require('../utils/admin-utils');
const config = require('../../core/shared/config');
let request;

function assertCorrectHeaders(res) {
  assert.equal(res.headers['x-cache-invalidate'], undefined);
  assertExists(res.headers.date);
}

describe('Admin Routing', function () {
  beforeAll(async function () {
    adminUtils.stubAdminFiles();

    await testUtils.startGhost();
    request = supertest.agent(config.get('url'));
  });

  describe('Assets', function () {
    it('should return 404 for unknown assets', async function () {
      await request
        .get('/ghost/assets/not-found.js')
        .expect('Cache-Control', testUtils.cacheRules.private)
        .expect(404)
        .expect(assertCorrectHeaders);
    });

    it('should retrieve built assets', async function () {
      await request
        .get('/ghost/assets/admin.js')
        .expect('Cache-Control', testUtils.cacheRules.yearImmutable)
        .expect('Access-Control-Allow-Origin', '*')
        .expect(200)
        .expect(assertCorrectHeaders);
    });
  });

  describe('Auth Frame', function () {
    beforeAll(function () {
      // ensure the admin-auth folder exists so serveStatic doesn't fall through
      adminUtils.stubAuthFrameFiles(configUtils.config.getContentPath('public'));
    });

    it('Renders 204 with no admin session cookie', async function () {
      await request
        .get('/ghost/auth-frame/')
        .set('Origin', config.get('url'))
        .expect(204)
        .expect('Cache-Control', 'public, max-age=0');
    });

    it('Renders static file with admin session cookie', async function () {
      await request
        .get('/ghost/auth-frame/')
        .set('Origin', config.get('url'))
        .set('Cookie', ['ghost-admin-api-session=abc; Path=/; HttpOnly; Secure; SameSite=Strict'])
        .expect(200);
    });

    it('Renders static file with the Better Auth session cookie', async function () {
      await request
        .get('/ghost/auth-frame/')
        .set('Origin', config.get('url'))
        .set('Cookie', ['theme=dark; __Secure-ghost-admin-api-session=abc'])
        .expect(200);
    });

    it('Renders static file with the __Host- Better Auth session cookie', async function () {
      await request
        .get('/ghost/auth-frame/')
        .set('Origin', config.get('url'))
        .set('Cookie', ['theme=dark; __Host-ghost-admin-api-session=abc'])
        .expect(200);
    });

    it('Renders 204 for a cookie that only contains the session cookie name', async function () {
      await request
        .get('/ghost/auth-frame/')
        .set('Origin', config.get('url'))
        .set('Cookie', ['not-ghost-admin-api-session=abc'])
        .expect(204);
    });
  });

  describe('Admin Redirects', function () {
    it('should redirect /GHOST/ to /ghost/', async function () {
      await request
        .get('/GHOST/')
        .expect('Location', '/ghost/')
        .expect(301)
        .expect(assertCorrectHeaders);
    });
  });

  // we'll use X-Forwarded-Proto: https to simulate an 'https://' request behind a proxy
  describe('Require HTTPS - redirect', function () {
    beforeAll(async function () {
      configUtils.set('url', 'https://localhost:2390');
      urlUtils.stubUrlUtilsFromConfig();

      await testUtils.startGhost();
      request = supertest.agent(configUtils.getServerUrl());
    });

    afterAll(async function () {
      await urlUtils.restore();
      await configUtils.restore();
    });

    it('should redirect admin access over non-HTTPS', async function () {
      await request
        .get('/ghost/')
        .expect('Location', /^https:\/\/localhost:2390\/ghost\//)
        .expect(301)
        .expect(assertCorrectHeaders);
    });

    it('should allow admin access over HTTPS', async function () {
      await request
        .get('/ghost/')
        .set('X-Forwarded-Proto', 'https')
        .expect(200)
        .expect(assertCorrectHeaders);
    });
  });

  describe('built template', function () {
    beforeEach(function () {
      configUtils.set('paths:adminAssets', path.resolve('test/utils/fixtures/admin-build'));
    });

    afterEach(async function () {
      await configUtils.restore();
    });

    it('serves assets in production', async function () {
      configUtils.set('env', 'production');

      const prodTemplate = fs
        .readFileSync(path.resolve('test/utils/fixtures/admin-build/index.html'))
        .toString();

      const res = await request.get('/ghost/').set('X-Forwarded-Proto', 'https').expect(200);

      assert.equal(res.text, prodTemplate);
    });

    it('serves assets when not in production', async function () {
      const devTemplate = fs
        .readFileSync(path.resolve('test/utils/fixtures/admin-build/index.html'))
        .toString();

      const res = await request.get('/ghost/').set('X-Forwarded-Proto', 'https').expect(200);

      assert.equal(res.text, devTemplate);
    });

    it("generates it's own ETag header from file contents", async function () {
      const res = await request.get('/ghost/').set('X-Forwarded-Proto', 'https').expect(200);

      assertExists(res.headers.etag);
      assert.equal(res.headers.etag, '8793333e8e91cde411b1336c58ec6ef3');
    });
  });
});
