const assert = require('node:assert/strict');
const { agentProvider, configUtils, mockManager, matchers } = require('../../utils/e2e-framework');
const { anyEtag, stringMatching, anyContentLength, anyContentVersion, anyUuid } = matchers;

describe('Site API', function () {
  let agent;
  let membersAgent;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    membersAgent = await agentProvider.getMembersAPIAgent();
  });

  afterEach(async function () {
    mockManager.restore();
    await configUtils.restore();
  });

  it('can retrieve config and all expected properties', async function () {
    await agent
      .get('site/')
      .matchBodySnapshot({
        site: {
          version: stringMatching(/\d+\.\d+/),
          site_uuid: anyUuid,
        },
      })
      .matchHeaderSnapshot({
        etag: anyEtag,
        'content-length': anyContentLength,
        'content-version': anyContentVersion,
      });
  });

  describe('auth', function () {
    const authOf = async () => (await agent.get('site/').expectStatus(200)).body.site.auth;

    it('keeps the Ghost client on the legacy engine, whatever the flags', async function () {
      configUtils.set('auth', { engine: 'legacy' });
      mockManager.mockLabsEnabled('betterAuthAdminClient');
      mockManager.mockLabsEnabled('staffAuthenticatorApp');

      assert.deepEqual(await authOf(), {
        engine: 'legacy',
        client: 'ghost',
        methods: { sso: { enabled: false, required: false, recovery: false }, totp: false },
      });
    });

    it('uses the Better Auth client when its flag is on', async function () {
      configUtils.set('auth', { engine: 'better-auth', sso: { enabled: false } });
      mockManager.mockLabsDisabled('betterAuthAdminClient');
      assert.equal((await authOf()).client, 'ghost');

      mockManager.mockLabsEnabled('betterAuthAdminClient');
      assert.equal((await authOf()).client, 'better-auth');
    });

    it('offers authenticator apps behind their flag, with the native client', async function () {
      configUtils.set('auth', { engine: 'better-auth', sso: { enabled: false } });
      mockManager.mockLabsDisabled('betterAuthAdminClient');
      mockManager.mockLabsEnabled('staffAuthenticatorApp');

      assert.deepEqual(await authOf(), {
        engine: 'better-auth',
        client: 'better-auth',
        methods: { sso: { enabled: false, required: false, recovery: false }, totp: true },
      });
    });

    it('reports a config provider, and whether it is required, never its settings', async function () {
      configUtils.set('auth', {
        engine: 'better-auth',
        sso: {
          enabled: true,
          provider: {
            issuer: 'https://idp.example.com',
            clientId: 'ghost',
            clientSecret: 'shhh',
            domain: 'example.com',
            required: true,
          },
        },
      });

      const auth = await authOf();
      // Config-managed: no recovery codes, operators change config instead
      assert.deepEqual(auth.methods.sso, { enabled: true, required: true, recovery: false });
      assert.equal(auth.client, 'better-auth');
      const body = JSON.stringify(auth);
      assert.ok(!body.includes('shhh') && !body.includes('idp.example.com'));
    });

    it('does not offer SSO while auth:sso is off, even with a provider', async function () {
      configUtils.set('auth', {
        engine: 'better-auth',
        sso: {
          enabled: false,
          provider: {
            issuer: 'https://idp.example.com',
            clientId: 'ghost',
            clientSecret: 'shhh',
            domain: 'example.com',
          },
        },
      });

      assert.deepEqual((await authOf()).methods.sso, {
        enabled: false,
        required: false,
        recovery: false,
      });
    });

    it('is left off the frontend’s site endpoint', async function () {
      const { body } = await membersAgent.get('/api/site').expectStatus(200);
      assert.equal(body.site.auth, undefined);
      assert.ok(body.site.title);
    });
  });
});
