import assert from 'node:assert/strict';
import sinon from 'sinon';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const settingsCache = require('../../../core/shared/settings-cache');
const privateSiteAccess = require('../../../core/shared/private-site-access');

describe('Private site grants Admin API', function () {
  let agent: {
    get: (_url: string) => any;
    resetAuthentication: () => void;
    loginAsOwner: () => Promise<void>;
    loginAsAdmin: () => Promise<void>;
    loginAsEditor: () => Promise<void>;
    loginAsAuthor: () => Promise<void>;
    loginAsContributor: () => Promise<void>;
    useStaffTokenForOwner: () => Promise<void>;
    useStaffTokenForContributor: () => Promise<void>;
    useZapierAdminAPIKey: () => Promise<void>;
    useBackupAdminAPIKey: () => Promise<void>;
  };
  let settings: Record<string, unknown>;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users', 'integrations', 'api_keys');
  });

  beforeEach(function () {
    settings = { is_private: true, password: 'abc123' };
    const get = settingsCache.get.bind(settingsCache);
    sinon
      .stub(settingsCache, 'get')
      .callsFake((key: unknown, options: unknown) =>
        String(key) in settings ? settings[String(key)] : get(key, options),
      );
  });

  afterEach(function () {
    sinon.restore();
  });

  async function expectGrant() {
    const { body, headers } = await agent.get('settings/private_site_grants/').expectStatus(200);

    assert.match(headers['cache-control'], /no-store/);
    assert.deepEqual(Object.keys(body), ['private_site_grants']);
    assert.equal(body.private_site_grants.length, 1);

    const [{ grant, expires_at: expiresAt }] = body.private_site_grants;
    const lifetime = new Date(expiresAt).getTime() - Date.now();
    assert.ok(lifetime > 0 && lifetime <= 60 * 1000, `${lifetime}`);
    assert.equal(
      privateSiteAccess.hasGrantHeader({ headers: { [privateSiteAccess.GRANT_HEADER]: grant } }),
      true,
    );
  }

  for (const role of ['Owner', 'Admin', 'Editor', 'Author', 'Contributor'] as const) {
    it(`gives a grant to a signed-in ${role}`, async function () {
      await agent[`loginAs${role}`]();
      await expectGrant();
    });
  }

  it('gives a grant to a staff token', async function () {
    await agent.useStaffTokenForContributor();
    await expectGrant();
  });

  it('gives a grant to an integration that can read settings', async function () {
    await agent.useZapierAdminAPIKey();
    await expectGrant();
  });

  it('refuses an integration that cannot read settings', async function () {
    await agent.useBackupAdminAPIKey();
    await agent.get('settings/private_site_grants/').expectStatus(403);
  });

  it('refuses a request without a session', async function () {
    agent.resetAuthentication();
    await agent.get('settings/private_site_grants/').expectStatus(403);
  });

  it('returns no grant when the site is not private', async function () {
    settings.is_private = false;
    await agent.useStaffTokenForOwner();

    const { body } = await agent.get('settings/private_site_grants/').expectStatus(200);
    assert.deepEqual(body, { private_site_grants: [] });
  });

  it('returns no grant when the site has no access code', async function () {
    settings.password = '';
    await agent.useStaffTokenForOwner();

    const { body } = await agent.get('settings/private_site_grants/').expectStatus(200);
    assert.deepEqual(body, { private_site_grants: [] });
  });
});
