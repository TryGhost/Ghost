import assert from 'node:assert/strict';
import type { Knex } from 'knex';

const { agentProvider, fixtureManager } =
  require('../../utils/e2e-framework') as typeof import('../../utils/e2e-framework');
const models = require('../../../core/server/models');

describe('Bookshelf action logging', function () {
  let agent: Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;
  const staffContext = () => ({ user: fixtureManager.get('users', 0).id });
  const rowFor = (id: string, knex: Knex = models.Base.knex) =>
    knex('actions').where({ resource_type: 'snippet', resource_id: id }).first();
  const snippetData = (name: string) => ({ name, mobiledoc: '{}' });

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users');
    await agent.loginAsOwner();
  });

  it('makes the action visible within the transaction and discards it on savepoint rollback', async function () {
    const user = fixtureManager.get('users', 0).id;
    const context = { user, principal: { kind: 'app', app: { id: 'installation-id' } } };
    const knex: Knex = models.Base.knex;
    const committed = await knex.transaction<string>(async (transacting) => {
      let rolledBackId: string | undefined;
      await transacting.transaction(async (savepoint) => {
        const snippet = await models.Snippet.add(snippetData('Rolled-back snippet'), {
          context,
          transacting: savepoint,
        });
        rolledBackId = snippet.id;
        assert.ok(await rowFor(snippet.id, savepoint));
        await savepoint.rollback();
      });
      assert.ok(rolledBackId);
      assert.equal(await rowFor(rolledBackId, transacting), undefined);
      assert.equal(await transacting('snippets').where({ id: rolledBackId }).first(), undefined);

      const snippet = await models.Snippet.add(snippetData('Committed snippet'), {
        context,
        transacting,
      });
      assert.ok(await rowFor(snippet.id, transacting));
      return snippet.id;
    });

    const filter = encodeURIComponent(`resource_type:snippet+resource_id:'${committed}'`);
    const { body } = await agent.get(`actions/?filter=${filter}`).expectStatus(200);
    assert.equal(body.actions.length, 1);
    const [row] = body.actions;
    assert.equal(row.actor_id, user);
    assert.equal(row.event, 'added');
    assert.deepEqual(JSON.parse(row.context), {
      primary_name: 'Committed snippet',
      app_installation_id: 'installation-id',
    });
  });

  it('rolls back standalone adds and bulk changes when the action insert fails', async function () {
    const options = { context: staffContext() };
    const knex: Knex = models.Base.knex;
    const snippet = await models.Snippet.add(snippetData('Existing snippet'), {
      context: { internal: true },
    });

    await knex.raw(`
      CREATE TRIGGER reject_snippet_action BEFORE INSERT ON actions FOR EACH ROW
      BEGIN
        IF NEW.resource_type = 'snippet' THEN
          SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Snippet audit insert failed';
        END IF;
      END
    `);
    try {
      await assert.rejects(
        models.Snippet.add(snippetData('Failed add'), options),
        /Snippet audit insert failed/,
      );
      await assert.rejects(
        knex.transaction((transacting) =>
          models.Snippet.bulkEdit([snippet.id], 'snippets', {
            ...options,
            data: { name: 'Failed edit' },
            transacting,
          }),
        ),
        /Snippet audit insert failed/,
      );
      await assert.rejects(
        models.Snippet.bulkDestroy([snippet.id], 'snippets', options),
        /Snippet audit insert failed/,
      );
    } finally {
      await knex.raw('DROP TRIGGER reject_snippet_action');
    }

    assert.equal(await knex('snippets').where({ name: 'Failed add' }).first(), undefined);
    assert.equal(
      (await knex('snippets').where({ id: snippet.id }).first())?.name,
      'Existing snippet',
    );
    assert.equal(await rowFor(snippet.id), undefined);

    await models.Snippet.bulkDestroy([snippet.id], 'snippets', options);
    const deleted = await rowFor(snippet.id);
    assert.equal(deleted.event, 'deleted');
    assert.deepEqual(JSON.parse(deleted.context), { primary_name: 'Existing snippet' });
  });

  it('rolls back the entire settings batch when the second action insert fails', async function () {
    const knex: Knex = models.Base.knex;
    const settings = () =>
      knex('settings')
        .whereIn('key', ['title', 'description'])
        .orderBy('key')
        .select('key', 'value');
    const before = await settings();
    await knex.raw(`
      CREATE TRIGGER reject_description_action BEFORE INSERT ON actions FOR EACH ROW
      BEGIN
        IF NEW.resource_type = 'setting' AND JSON_UNQUOTE(JSON_EXTRACT(NEW.context, '$.key')) = 'description' THEN
          SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Description audit insert failed';
        END IF;
      END
    `);
    try {
      await assert.rejects(
        models.Settings.edit(
          [
            { key: 'title', value: 'Failed title' },
            { key: 'description', value: 'Failed description' },
          ],
          { context: staffContext() },
        ),
        /Description audit insert failed/,
      );
    } finally {
      await knex.raw('DROP TRIGGER reject_description_action');
    }
    assert.deepEqual(await settings(), before);
    assert.deepEqual(await knex('actions').where({ resource_type: 'setting' }), []);
  });
});
