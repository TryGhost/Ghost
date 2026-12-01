const { agentProvider, matchers } = require('../../utils/e2e-framework');
const {
  anyEtag,
  stringMatching,
  anyContentLength,
  anyContentVersion,
  anyUuid,
  anyString,
  anyBoolean,
} = matchers;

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
          // Depends on the lane's auth:engine and labs flags
          auth: { engine: anyString, client: anyString, methods: { totp: anyBoolean } },
        },
      })
      .matchHeaderSnapshot({
        etag: anyEtag,
        'content-length': anyContentLength,
        'content-version': anyContentVersion,
      });
  });
});
