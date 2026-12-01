const assert = require('node:assert/strict');
const { agentProvider, matchers, configUtils } = require('../../utils/e2e-framework');
const { anyEtag, stringMatching, anyContentLength, anyContentVersion, anyUuid } = matchers;

describe('Site API', function () {
  let agent;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
  });

  it('can retrieve config and all expected properties', async function () {
    await agent
      .get('site/')
      .matchBodySnapshot({
        site: {
          version: stringMatching(/\d+\.\d+/),
          site_uuid: anyUuid,
          // CI runs this suite under both auth engines
          auth: { engine: stringMatching(/^(legacy|better-auth)$/) },
        },
      })
      .matchHeaderSnapshot({
        etag: anyEtag,
        'content-length': anyContentLength,
        'content-version': anyContentVersion,
      });
  });

  it('says how staff sign in, with Team SSO off unless auth:sso is set', async function () {
    const { body } = await agent.get('site/').expectStatus(200);

    assert.deepEqual(body.site.auth, {
      engine: configUtils.config.get('auth:engine'),
      methods: { sso: { enabled: false } },
    });
  });

  it('leaves the field off the frontend’s site response', async function () {
    const membersAgent = await agentProvider.getMembersAPIAgent();
    const { body } = await membersAgent.get('api/site').expectStatus(200);

    assert.equal(Object.hasOwn(body.site, 'auth'), false);
  });
});
