import assert from 'node:assert/strict';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;

describe('Bulk edits of pages', function () {
  let agent: Agent;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users');
    await agent.loginAsOwner();
    for (const title of ['First page', 'Second page']) {
      await agent
        .post('pages/')
        .body({ pages: [{ title, tags: [{ name: 'Bulk pages' }] }] })
        .expectStatus(201);
    }
  });

  it('records a bulk edit of pages as an edit of pages', async function () {
    await agent
      .put(`pages/bulk/?filter=${encodeURIComponent('tag:bulk-pages+status:draft')}`)
      .body({ bulk: { action: 'feature' } })
      .expectStatus(200);

    const recorded = await vi.waitFor(async () => {
      const { body } = await agent
        .get(
          `actions/?filter=${encodeURIComponent('resource_type:post+event:edited+resource_id:null')}`,
        )
        .expectStatus(200);
      assert.equal(body.actions.length, 1);
      return body.actions[0];
    });
    assert.deepEqual(JSON.parse(recorded.context), {
      count: 2,
      action_name: 'featured',
      type: 'page',
    });
  });
});
