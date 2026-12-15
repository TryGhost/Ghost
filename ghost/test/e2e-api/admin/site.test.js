const assert = require('node:assert/strict');
const { agentProvider, configUtils, matchers } = require('../../utils/e2e-framework');
const { anyEtag, stringMatching, anyContentLength, anyContentVersion, anyUuid, anyString } =
  matchers;

describe('Site API', function () {
  let agent;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
  });

  afterEach(async function () {
    await configUtils.restore();
  });

  it('can retrieve config and all expected properties', async function () {
    await agent
      .get('site/')
      .matchBodySnapshot({
        site: {
          version: stringMatching(/\d+\.\d+/),
          site_uuid: anyUuid,
          // Follows the lane's auth:engine
          auth: { engine: anyString, client: anyString },
        },
      })
      .matchHeaderSnapshot({
        etag: anyEtag,
        'content-length': anyContentLength,
        'content-version': anyContentVersion,
      });
  });

  it('tells Admin which client signs staff in on each engine', async function () {
    configUtils.set('auth:engine', 'legacy');
    let { body } = await agent.get('site/').expectStatus(200);
    assert.deepEqual(body.site.auth, { engine: 'legacy', client: 'ghost' });

    configUtils.set('auth:engine', 'better-auth');
    ({ body } = await agent.get('site/').expectStatus(200));
    assert.deepEqual(body.site.auth, { engine: 'better-auth', client: 'better-auth' });
  });

  it('leaves auth off the frontend’s site endpoint', async function () {
    const membersAgent = await agentProvider.getMembersAPIAgent();
    const { body } = await membersAgent.get('/api/site').expectStatus(200);
    assert.equal(body.site.auth, undefined);
    assert.ok(body.site.title);
  });
});
