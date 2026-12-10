import assert from 'node:assert/strict';
import logging from '@tryghost/logging';
import nock from 'nock';
import sinon from 'sinon';
import { CHALLENGE_PATH } from '@tryghost/app-contracts/identity';
import {
  answerTestChallenge,
  generateTestAppKeys,
  signTestManifest,
  type TestAppKeys,
} from '../../utils/app-identity';
import { insertTestInstallation, issueTestAppToken } from '../../utils/app-installations';
import { agentProvider, fixtureManager, mockManager } from '../../utils/e2e-framework';

// Required, not imported, so this is the same module instance Ghost initialised at boot.
const appInstallations: typeof import('../../../core/server/services/app-installations').default =
  require('../../../core/server/services/app-installations').default;
const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');

const MARKETPLACE_URL = 'https://marketplace.example.com/ghost-app.json';
const MOVED_URL = 'https://apps.example.com/ghost-app.json';

// Apps get tokens from Better Auth's OAuth provider, so they open only under its engine
const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & {
  [method: string]: any;
};

describe.skipIf(!isBetterAuth)('System slots Admin API', function () {
  let agent: Agent;
  let keys: TestAppKeys;
  const knex = () => models.Base.knex;

  /** The marketplace's manifest, which `serve` signs with `identity`. */
  const manifest = (overrides: Record<string, unknown> = {}, appKeys = keys) => ({
    id: 'org.ghost.marketplace',
    name: 'Marketplace',
    description: 'Apps to install.',
    author: { name: 'Ghost', url: 'https://ghost.org' },
    accent_color: '#15171a',
    icon: { name: 'layout-grid' },
    surfaces: [{ type: 'admin_page', url: '/browse' }],
    scopes: [],
    identity_key: appKeys.identity.publicJwk,
    backend_key: appKeys.backend.publicJwk,
    development: false,
    ...overrides,
  });

  /** Serves a manifest from `url`, signed with `appKeys`, answering challenges on its origin. */
  const serve = (
    body: Record<string, unknown>,
    url = MARKETPLACE_URL,
    appKeys = keys,
    times = 1,
  ) => {
    const { origin, pathname } = new URL(url);
    nock(origin)
      .post(CHALLENGE_PATH)
      .times(times)
      .reply(async (_uri, challenge) => [
        200,
        await answerTestChallenge(
          typeof challenge === 'string' ? challenge : JSON.stringify(challenge),
          appKeys.backend,
          origin + CHALLENGE_PATH,
        ),
      ]);
    const signed = signTestManifest({ manifest_url: url, ...body }, appKeys.identity);
    nock(origin)
      .get(pathname)
      .times(times)
      .reply(async () => [200, await signed]);
  };

  const configure = (url: string | null) =>
    configUtils.set('apps:slots:marketplace:manifestUrl', url);

  /** Starts the marketplace slot's session, as Admin does when Browse opens. */
  const startMarketplace = (status = 200) =>
    agent.post('apps/slots/marketplace/sessions/').expectStatus(status);

  const installations = () =>
    knex()('app_installations').orderBy('created_at', 'asc').orderBy('id', 'asc');

  /** Fills the slots as Ghost does in the background once it boots. */
  const fillSlots = () => appInstallations.service.fillSlots();

  /**
   * Waits for the re-checks a slot session started in the background. Reads the service's own
   * record of them, as nothing else can say when they're done.
   */
  const rechecked = async () => {
    const service = appInstallations.service as unknown as {
      rechecking: Map<string, Promise<void>>;
    };
    await Promise.allSettled(service.rechecking.values());
  };

  const staffHistory = () => knex()('actions').where('resource_type', 'app_installation');

  beforeAll(async function () {
    keys = await generateTestAppKeys();
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users');
    // Once: signing in is rate limited. Tests that sign in another way come last.
    await agent.loginAsOwner();
  });

  beforeEach(function () {
    mockManager.disableNetwork();
  });

  afterEach(async function () {
    sinon.restore();
    nock.cleanAll();
    mockManager.restore();
    await configUtils.restore();
    await knex()('oauth_access_tokens').del();
    await knex()('oauth_clients').del();
    await knex()('app_installation_manifests').del();
    await knex()('app_installations').del();
    await knex()('actions').where('resource_type', 'app_installation').del();
  });

  describe('filling a slot, as Ghost does once it boots', function () {
    it('installs the app the config names, with no review and nothing in the staff history', async function () {
      configure(MARKETPLACE_URL);
      serve(manifest());

      await fillSlots();

      const [row] = await installations();
      assert.equal(row.app_id, 'org.ghost.marketplace');
      assert.equal(row.slot, 'marketplace');
      assert.equal(row.status, 'active');
      assert.deepEqual(await staffHistory(), []);
    });

    it('does nothing, and logs nothing, when the config names no app', async function () {
      const error = sinon.stub(logging, 'error');

      await fillSlots();

      assert.equal((await installations()).length, 0);
      sinon.assert.notCalled(error);
    });

    it('changes nothing when the slot is filled as the config says', async function () {
      configure(MARKETPLACE_URL);
      serve(manifest());
      await fillSlots();

      // No manifest is served this time, so a fetch would fail
      await fillSlots();

      assert.equal((await installations()).length, 1);
    });

    it('moves the slot’s app to the URL the config names now, keeping the installation', async function () {
      configure(MARKETPLACE_URL);
      serve(manifest());
      await fillSlots();
      const [before] = await installations();
      configure(MOVED_URL);
      serve(manifest(), MOVED_URL);

      await fillSlots();

      const [after] = await installations();
      assert.equal(after.id, before.id);
      assert.equal((await installations()).length, 1);
      const approved = await knex()('app_installation_manifests')
        .where({ id: after.manifest_id })
        .first();
      assert.equal(approved.manifest_url, MOVED_URL);
      assert.deepEqual(await staffHistory(), []);
    });

    it('replaces the slot’s app when the config names another, uninstalling the old one', async function () {
      configure(MARKETPLACE_URL);
      serve(manifest());
      await fillSlots();
      const [old] = await installations();
      const otherKeys = await generateTestAppKeys();
      configure(MOVED_URL);
      serve(manifest({ id: 'com.example.directory' }, otherKeys), MOVED_URL, otherKeys);

      await fillSlots();

      const rows = await installations();
      assert.equal(rows.length, 2);
      assert.deepEqual(
        rows.map(({ app_id, status, slot }: Record<string, unknown>) => [app_id, status, slot]),
        [
          ['org.ghost.marketplace', 'uninstalled', null],
          ['com.example.directory', 'active', 'marketplace'],
        ],
      );
      assert.equal(rows[0].id, old.id);
      assert.deepEqual(await staffHistory(), []);
    });

    it('uninstalls the slot’s app once the config names none', async function () {
      configure(MARKETPLACE_URL);
      serve(manifest());
      await fillSlots();
      configure(null);

      await fillSlots();

      const [row] = await installations();
      assert.equal(row.status, 'uninstalled');
      assert.equal(row.slot, null);
    });

    it('logs and leaves the slot as it was when the app the config names is signed with another key', async function () {
      configure(MARKETPLACE_URL);
      serve(manifest());
      await fillSlots();
      const impostor = await generateTestAppKeys();
      configure(MOVED_URL);
      serve(manifest({}, impostor), MOVED_URL, impostor);
      const error = sinon.stub(logging, 'error');

      await fillSlots();

      sinon.assert.calledOnce(error);
      const rows = await installations();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].slot, 'marketplace');
    });
  });

  describe('POST /apps/slots/:slot/sessions/', function () {
    it('says the slot is empty when the config names no app', async function () {
      const { body } = await startMarketplace(404);

      assert.equal(body.errors[0].code, 'APP_SLOT_EMPTY');
      assert.equal((await installations()).length, 0);
    });

    it('opens the slot’s app, filled once Ghost booted', async function () {
      configure(MARKETPLACE_URL);
      serve(manifest(), MARKETPLACE_URL, keys, 2);
      await fillSlots();
      const [row] = await installations();

      const { body } = await startMarketplace();
      await rechecked();

      const [session] = body.app_sessions;
      assert.equal(session.installation.id, row.id);
      assert.equal(session.installation.slot, 'marketplace');
      assert.equal(session.installation.status, 'active');
      assert.equal(typeof session.token.access_token, 'string');
      assert.equal(session.preview, null);
    });

    it('fills the slot first when Ghost couldn’t', async function () {
      configure(MARKETPLACE_URL);
      serve(manifest(), MARKETPLACE_URL, keys, 2);

      const { body } = await startMarketplace();
      await rechecked();

      assert.equal(body.app_sessions[0].installation.app_id, 'org.ghost.marketplace');
      assert.equal((await installations()).length, 1);
      assert.deepEqual(await staffHistory(), []);
    });

    it('opens without waiting for the re-check, which runs in the background', async function () {
      configure(MARKETPLACE_URL);
      serve(manifest());
      await fillSlots();
      const error = sinon.stub(logging, 'error');

      // No manifest is served, so the re-check fails, but not the session
      const { body } = await startMarketplace();
      await rechecked();

      assert.equal(body.app_sessions[0].installation.status, 'active');
      sinon.assert.calledOnce(error);
    });

    it('applies changes that would suspend another app in the background, as the config approves them', async function () {
      configure(MARKETPLACE_URL);
      serve(manifest());
      await fillSlots();
      serve(manifest({ scopes: ['post:browse'] }));

      const { body } = await startMarketplace();
      await rechecked();

      // The session opened on the manifest approved before the re-check
      assert.deepEqual(body.app_sessions[0].installation.manifest.scopes, []);
      const { body: after } = await agent
        .get(`apps/installations/${body.app_sessions[0].installation.id}/`)
        .expectStatus(200);
      const [installation] = after.app_installations;
      assert.equal(installation.status, 'active');
      assert.deepEqual(installation.manifest.scopes, ['post:browse']);
    });

    it('logs a manifest signed with another key at the same URL, and keeps running the approved one', async function () {
      configure(MARKETPLACE_URL);
      serve(manifest());
      await fillSlots();
      const impostor = await generateTestAppKeys();
      serve(manifest({ name: 'Impostor' }, impostor), MARKETPLACE_URL, impostor);
      const error = sinon.stub(logging, 'error');

      const { body } = await startMarketplace();
      await rechecked();

      sinon.assert.calledOnce(error);
      assert.equal(body.app_sessions[0].installation.manifest.name, 'Marketplace');
      const [row] = await installations();
      const approved = await knex()('app_installation_manifests')
        .where({ id: row.manifest_id })
        .first();
      assert.equal(JSON.parse(approved.manifest).name, 'Marketplace');
      assert.equal(row.status, 'active');
    });

    it('keeps opening the slot’s app when the app the config names now can’t be used', async function () {
      configure(MARKETPLACE_URL);
      serve(manifest());
      await fillSlots();
      const [filled] = await installations();
      const impostor = await generateTestAppKeys();
      configure(MOVED_URL);
      serve(manifest({}, impostor), MOVED_URL, impostor);
      // The re-check of the app that keeps running.
      serve(manifest());
      const error = sinon.stub(logging, 'error');

      const { body } = await startMarketplace();
      await rechecked();

      assert.equal(body.app_sessions[0].installation.id, filled.id);
      sinon.assert.calledOnce(error);
      const rows = await installations();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].status, 'active');
      assert.equal(rows[0].slot, 'marketplace');
    });

    it('keeps opening the slot’s app when another app the config names has an icon that won’t load', async function () {
      configure(MARKETPLACE_URL);
      serve(manifest());
      await fillSlots();
      const [filled] = await installations();
      const otherKeys = await generateTestAppKeys();
      configure(MOVED_URL);
      serve(
        manifest({ id: 'com.example.directory', icon: { url: '/icon.svg' } }, otherKeys),
        MOVED_URL,
        otherKeys,
      );
      nock(new URL(MOVED_URL).origin).get('/icon.svg').reply(404);
      // The re-check of the app that keeps running.
      serve(manifest());
      const error = sinon.stub(logging, 'error');

      const { body } = await startMarketplace();
      await rechecked();

      assert.equal(body.app_sessions[0].installation.id, filled.id);
      sinon.assert.calledOnce(error);
      const rows = await installations();
      assert.deepEqual(
        rows.map(({ id, status, slot }: Record<string, unknown>) => [id, status, slot]),
        [[filled.id, 'active', 'marketplace']],
      );
    });

    it('keeps opening the slot’s app when it moves to a URL whose icon won’t load', async function () {
      configure(MARKETPLACE_URL);
      serve(manifest());
      await fillSlots();
      const [filled] = await installations();
      configure(MOVED_URL);
      serve(manifest({ icon: { url: '/icon.svg' } }), MOVED_URL);
      nock(new URL(MOVED_URL).origin).get('/icon.svg').reply(404);
      // The re-check of the app that keeps running.
      serve(manifest());
      const error = sinon.stub(logging, 'error');

      const { body } = await startMarketplace();
      await rechecked();

      assert.equal(body.app_sessions[0].installation.id, filled.id);
      sinon.assert.calledOnce(error);
      const rows = await installations();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].manifest_id, filled.manifest_id);
      assert.equal(rows[0].status, 'active');
      assert.equal(rows[0].slot, 'marketplace');
    });

    it('refuses a slot that doesn’t exist', async function () {
      await agent.post('apps/slots/anything/sessions/').expectStatus(422);
    });
  });

  describe('an app filling a slot', function () {
    const installMarketplace = async () => {
      configure(MARKETPLACE_URL);
      serve(manifest());
      await fillSlots();
      const [installation] = await installations();
      return installation;
    };

    it('isn’t listed with the site’s apps', async function () {
      await installMarketplace();

      const { body } = await agent.get('apps/installations/').expectStatus(200);

      assert.deepEqual(body.app_installations, []);
    });

    it('can’t be uninstalled', async function () {
      const installation = await installMarketplace();

      const { body } = await agent
        .delete(`apps/installations/${installation.id}/`)
        .expectStatus(403);

      assert.equal(body.errors[0].code, 'APP_SYSTEM_APP');
      const row = await knex()('app_installations').where({ id: installation.id }).first();
      assert.equal(row.status, 'active');
    });
  });

  describe('GET /apps/marketplace/installations/', function () {
    const tokenFor = async (installationId: string) => {
      const { token } = await issueTestAppToken(knex(), {
        installationId,
        userId: fixtureManager.get('users', 0).id,
        clientScopes: [],
      });
      agent.clearCookies();
      return token;
    };

    it('refuses staff, who have the installations themselves', async function () {
      await agent.get('apps/marketplace/installations/').expectStatus(403);
    });

    it('lists the installed apps for the marketplace, with only their IDs and statuses', async function () {
      const marketplace = await insertTestInstallation(knex(), {
        scopes: [],
        keys,
        slot: 'marketplace',
      });
      const installed = await insertTestInstallation(knex(), { scopes: ['post:browse'], keys });
      const suspended = await insertTestInstallation(knex(), {
        scopes: [],
        keys,
        status: 'suspended',
      });
      await insertTestInstallation(knex(), { scopes: [], keys, status: 'uninstalled' });

      const { body } = await agent
        .get('apps/marketplace/installations/')
        .header('Authorization', `Bearer ${await tokenFor(marketplace)}`)
        .expectStatus(200);

      assert.deepEqual(body, {
        installations: [
          { app_id: `com.example.app${installed}`, status: 'active' },
          { app_id: `com.example.app${suspended}`, status: 'suspended' },
        ],
      });
    });

    it('refuses any other app', async function () {
      const other = await insertTestInstallation(knex(), { scopes: ['post:browse'], keys });

      const { body } = await agent
        .get('apps/marketplace/installations/')
        .header('Authorization', `Bearer ${await tokenFor(other)}`)
        .expectStatus(403);

      assert.equal(body.errors[0].code, 'APP_NOT_ALLOWED');
    });
  });

  describe('staff who can’t open apps', function () {
    it('can’t fill a slot', async function () {
      configure(MARKETPLACE_URL);
      await agent.loginAsEditor();

      await startMarketplace(403);
      assert.equal((await installations()).length, 0);
    });
  });
});
