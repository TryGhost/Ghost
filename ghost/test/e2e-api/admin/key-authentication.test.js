const assert = require('node:assert/strict');
const { assertExists } = require('../../utils/assertions');
const supertest = require('supertest');
const testUtils = require('../../utils');
const config = require('../../../core/shared/config');
const localUtils = require('./utils');
const configUtils = require('../../utils/config-utils');
const sinon = require('sinon');
const logging = require('@tryghost/logging');

describe('Admin API key authentication', function () {
  let request;

  beforeAll(async function () {
    await localUtils.startGhost();
    request = supertest.agent(config.get('url'));
    await testUtils.initFixtures('api_keys');
  });

  afterEach(function () {
    sinon.restore();
  });

  it('Can not access endpoint without a token header', async function () {
    const loggingStub = sinon.stub(logging, 'warn');
    await request
      .get(localUtils.API.getApiQuery('posts/'))
      .set('Authorization', `Ghost`)
      .expect('Content-Type', /json/)
      .expect('Cache-Control', testUtils.cacheRules.private)
      .expect(401);
    sinon.assert.calledOnce(loggingStub);
  });

  it('Can not access endpoint with a wrong endpoint token', async function () {
    const loggingStub = sinon.stub(logging, 'warn');
    await request
      .get(localUtils.API.getApiQuery('posts/'))
      .set('Authorization', `Ghost ${localUtils.getValidAdminToken('https://wrong.com')}`)
      .expect('Content-Type', /json/)
      .expect('Cache-Control', testUtils.cacheRules.private)
      .expect(401);
    sinon.assert.calledOnce(loggingStub);
  });

  it('Responds with a 401 when token is used before not before', async function () {
    await request
      .get(localUtils.API.getApiQuery('posts/'))
      .set(
        'Authorization',
        `Ghost ${localUtils.getValidAdminToken('/admin/', 0, {
          notBefore: '7d',
        })}`,
      )
      .expect('Content-Type', /json/)
      .expect('Cache-Control', testUtils.cacheRules.private)
      .expect(401);
  });

  it('Can access browse endpoint with correct token', async function () {
    await request
      .get(localUtils.API.getApiQuery('posts/'))
      .set('Authorization', `Ghost ${localUtils.getValidAdminToken('/admin/')}`)
      .expect('Content-Type', /json/)
      .expect('Cache-Control', testUtils.cacheRules.private)
      .expect(200);
  });

  it('Can create post', async function () {
    const post = {
      title: 'Post created with api_key',
    };

    const res = await request
      .post(localUtils.API.getApiQuery('posts/?include=authors'))
      .set('Origin', config.get('url'))
      .set('Authorization', `Ghost ${localUtils.getValidAdminToken('/admin/')}`)
      .send({
        posts: [post],
      })
      .expect('Content-Type', /json/)
      .expect('Cache-Control', testUtils.cacheRules.private)
      .expect(201);

    // falls back to owner user
    assert.equal(res.body.posts[0].authors.length, 1);
  });

  it('Can read users', async function () {
    const res = await request
      .get(localUtils.API.getApiQuery('users/'))
      .set('Origin', config.get('url'))
      .set('Authorization', `Ghost ${localUtils.getValidAdminToken('/admin/')}`)
      .expect('Content-Type', /json/)
      .expect('Cache-Control', testUtils.cacheRules.private)
      .expect(200);

    localUtils.API.checkResponse(res.body.users[0], 'user');
  });

  // Each role is checked with role:assign as the response is written, after the route's own check
  it('Can read the roles it may assign', async function () {
    const roles = async (query) => {
      const res = await request
        .get(localUtils.API.getApiQuery(`roles/${query}`))
        .set('Origin', config.get('url'))
        .set('Authorization', `Ghost ${localUtils.getValidAdminToken('/admin/')}`)
        .expect(200);
      return res.body.roles.map((role) => role.name);
    };

    const all = await roles('');
    assert.ok(all.includes('Owner'));
    assert.deepEqual(
      await roles('?permissions=assign'),
      all.filter((name) => name !== 'Owner'),
    );
  });

  describe('Host Settings: custom integration limits', function () {
    afterEach(function () {
      configUtils.set('hostSettings:limits', undefined);
    });

    it('Blocks the request when host limit is in place for custom integrations', async function () {
      configUtils.set('hostSettings:limits', {
        customIntegrations: {
          disabled: true,
          error: 'Custom limit error message',
        },
      });

      // NOTE: need to do a full reboot to reinitialize hostSettings
      await localUtils.startGhost();
      await testUtils.initFixtures('integrations');
      await testUtils.initFixtures('api_keys');

      const loggingStub = sinon.stub(logging, 'warn');

      const firstResponse = await request
        .get(localUtils.API.getApiQuery('posts/'))
        .set('Authorization', `Ghost ${localUtils.getValidAdminToken('/admin/')}`)
        .expect('Content-Type', /json/)
        .expect('Cache-Control', testUtils.cacheRules.private)
        .expect(403);

      assert.equal(firstResponse.body.errors[0].type, 'HostLimitError');
      assert.equal(firstResponse.body.errors[0].message, 'Custom limit error message');
      sinon.assert.calledOnce(loggingStub);

      // CASE: Test with a different API key, related to a core integration
      const secondResponse = await request
        .get(localUtils.API.getApiQuery('tags/'))
        .set('Authorization', `Ghost ${localUtils.getValidAdminToken('/admin/', 4)}`)
        .expect('Content-Type', /json/)
        .expect('Cache-Control', testUtils.cacheRules.private)
        .expect(200);

      assertExists(secondResponse.body.tags);
    });
  });
});
