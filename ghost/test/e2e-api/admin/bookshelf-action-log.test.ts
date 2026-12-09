import assert from 'node:assert/strict';
import type { Knex } from 'knex';

const { agentProvider, fixtureManager } =
  require('../../utils/e2e-framework') as typeof import('../../utils/e2e-framework');
const models = require('../../../core/server/models');

describe('Bookshelf action logging', function () {
  let agent: Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users');
    await agent.loginAsOwner();
  });

  it('records an action after commit and skips it after an explicit rollback', async function () {
    const user = fixtureManager.get('users', 0).id;
    const context = { user, principal: { kind: 'app', app: { id: 'installation-id' } } };
    const mobiledoc = '{}';
    const rowFor = (id: string, knex: Knex = models.Base.knex) =>
      knex('actions').where({ resource_type: 'snippet', resource_id: id }).first();

    let rolledBackId: string | undefined;
    await models.Base.transaction(async (transacting: Knex.Transaction) => {
      const snippet = await models.Snippet.add(
        { name: 'Rolled-back snippet', mobiledoc },
        { context, transacting },
      );
      rolledBackId = snippet.id;
      await transacting.rollback();
    });

    const committed = await models.Base.transaction(async (transacting: Knex.Transaction) => {
      const snippet = await models.Snippet.add(
        { name: 'Committed snippet', mobiledoc },
        { context, transacting },
      );
      assert.equal(await rowFor(snippet.id, transacting), undefined);
      return snippet;
    });

    const filter = encodeURIComponent(`resource_type:snippet+resource_id:'${committed.id}'`);
    const row = await vi.waitFor(async () => {
      const { body } = await agent.get(`actions/?filter=${filter}`).expectStatus(200);
      assert.equal(body.actions.length, 1);
      return body.actions[0];
    });
    assert.equal(row.actor_id, user);
    assert.equal(row.event, 'added');
    assert.deepEqual(JSON.parse(row.context), {
      primary_name: 'Committed snippet',
      app_installation_id: 'installation-id',
    });
    assert.ok(rolledBackId);
    assert.equal(await rowFor(rolledBackId), undefined);
  });
});
