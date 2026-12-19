import assert from 'node:assert/strict';
import sinon from 'sinon';
import type { InternalKeys } from '../../core/server/services/internal-keys';

const { agentProvider, fixtureManager } =
  require('../utils/e2e-framework') as typeof import('../utils/e2e-framework');
const configUtils = require('../utils/config-utils');
const models = require('../../core/server/models');
const db = require('../../core/server/data/db');
const { AdminAPITestAgent } = require('../utils/agents');
const adapterManager = require('../../core/legacy-registry/adapter-manager').getAdapterManager();
// Retain the same root and frontend consumer that boot and authentication use.
const internalKeysRoot = require('../../core/server/services/internal-keys')
  .default as typeof import('../../core/server/services/internal-keys').default;
const { getFrontendKey } = require('../../core/frontend/services/proxy');

// Staff sessions live in user_sessions under Better Auth
const sessionTable =
  configUtils.config.get('auth:engine') === 'better-auth' ? 'user_sessions' : 'sessions';

describe('Internal keys through cold boot and authentication reset', function () {
  let agents: Awaited<ReturnType<typeof agentProvider.getAgentsWithFrontend>> | undefined;
  const sandbox = sinon.createSandbox();
  let internalKeys: InternalKeys;

  beforeAll(async function () {
    configUtils.set('sentry:disabled', true);
    agents = await agentProvider.getAgentsWithFrontend();
    internalKeys = internalKeysRoot.service;
    await fixtureManager.init('users');
    await agents.adminAgent.loginAsOwner();
  });

  afterEach(function () {
    sandbox.restore();
  });

  afterAll(async function () {
    try {
      await agents?.ghostServer.stop();
    } finally {
      await configUtils.restore();
    }
  });

  it('rotates persisted keys, clears sessions and reschedules with the previous key', async function () {
    assert.ok(agents);
    const otherStaffAgent = new AdminAPITestAgent(agents.ghostServer.rootApp, {
      apiURL: '/ghost/api/admin/',
      originURL: configUtils.config.get('url'),
    });
    await otherStaffAgent.loginAsAdmin();
    const beforeReset = await db.knex(sessionTable).count({ count: '*' });
    assert.ok(Number(beforeReset[0].count) >= 2, 'Both staff sessions must exist before reset');
    const previousFrontendPromise = internalKeys.get('ghost-internal-frontend');
    const previousFrontend = await previousFrontendPromise;
    const previousScheduler = await internalKeys.get('ghost-scheduler');
    assert.equal(await getFrontendKey(), previousFrontend.secret);
    assert.deepEqual(
      await models.Integration.getApiKeyBySlug('ghost-internal-frontend', 'content'),
      previousFrontend,
    );
    const scheduler = adapterManager.getAdapter('scheduling');
    const reschedule = sandbox.spy(scheduler, 'rescheduleAll');

    await db.knex.raw(`
      CREATE TRIGGER reject_key_refresh_action BEFORE INSERT ON actions FOR EACH ROW
      BEGIN
        IF NEW.resource_type = 'api_key' AND NEW.event = 'refreshed' THEN
          SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Key refresh audit insert failed';
        END IF;
      END
    `);
    try {
      await agents.adminAgent.post('authentication/reset/').body({}).expectStatus(500);
    } finally {
      await db.knex.raw('DROP TRIGGER reject_key_refresh_action');
    }
    assert.deepEqual(await db.knex(sessionTable).count({ count: '*' }), beforeReset);
    assert.deepEqual(
      await models.Integration.getApiKeyBySlug('ghost-scheduler', 'admin'),
      previousScheduler,
    );
    assert.deepEqual(await db.knex('actions').where({ resource_type: 'security_action' }), []);
    sinon.assert.notCalled(reschedule);

    const { body } = await agents.adminAgent
      .post('authentication/reset/')
      .body({})
      .expectStatus(200);
    assert.equal(body.security_action[0].action, 'reset_authentication');
    assert.ok(body.security_action[0].api_keys_rotated >= 2);
    assert.ok(body.security_action[0].users_locked > 0);
    const refreshed = await db
      .knex('actions')
      .where({ resource_type: 'api_key', event: 'refreshed' });
    assert.equal(refreshed.length, body.security_action[0].api_keys_rotated);
    assert.ok(refreshed.every((row: { context: string }) => row.context === '{}'));
    sinon.assert.calledOnceWithExactly(reschedule, { previousKey: previousScheduler });
    const afterReset = await db.knex(sessionTable).count({ count: '*' });
    assert.equal(Number(afterReset[0].count), 0, 'Reset must delete every persisted staff session');

    const currentFrontend = await models.Integration.getApiKeyBySlug(
      'ghost-internal-frontend',
      'content',
    );
    const currentScheduler = await models.Integration.getApiKeyBySlug('ghost-scheduler', 'admin');
    assert.equal(currentFrontend.id, previousFrontend.id);
    assert.notEqual(currentFrontend.secret, previousFrontend.secret);
    assert.equal(currentScheduler.id, previousScheduler.id);
    assert.notEqual(currentScheduler.secret, previousScheduler.secret);
    assert.equal(await getFrontendKey(), currentFrontend.secret);
    assert.deepEqual(await internalKeys.get('ghost-scheduler'), currentScheduler);
    // Invalidating the map does not revoke a promise already held by a caller.
    assert.equal(await previousFrontendPromise, previousFrontend);
    await agents.adminAgent.get('users/me/').expectStatus(403);
    await otherStaffAgent.get('users/me/').expectStatus(403);

    // Staff sessions are gone. Use the integration's newly rotated key to read History.
    await otherStaffAgent.useZapierAdminAPIKey();
    const filter = encodeURIComponent('resource_type:security_action+event:edited');
    const history = await otherStaffAgent
      .get(`actions/?filter=${filter}&include=actor,resource`)
      .expectStatus(200);
    assert.equal(history.body.actions.length, 1);
    const [action] = history.body.actions;
    assert.equal(action.resource_id, null);
    assert.equal(action.resource, undefined);
    assert.equal(action.actor_type, 'user');
    assert.equal(action.actor.id, fixtureManager.get('users', 0).id);
    assert.deepEqual(JSON.parse(action.context), {
      action_name: 'reset_authentication',
      api_keys_rotated: body.security_action[0].api_keys_rotated,
      users_locked: body.security_action[0].users_locked,
    });
  });
});
