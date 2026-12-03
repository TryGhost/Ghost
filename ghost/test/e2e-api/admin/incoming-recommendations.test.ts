import assert from 'node:assert/strict';
import { beforeAll, describe, it } from 'vitest';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';
import { internal } from '../../utils/fixtures/context';
const models = require('../../../core/server/models');

describe('Incoming Recommendations Admin API', function () {
  let agent: Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users');
    await agent.loginAsOwner();
  });

  it('Leaves out recommendations whose mention was deleted', async function () {
    const mentions = [
      { source: 'https://kept.example/.well-known/recommendations.json', deleted: false },
      { source: 'https://deleted.example/.well-known/recommendations.json', deleted: true },
    ];
    for (const mention of mentions) {
      await models.Mention.add(
        { ...mention, target: 'https://site.example/', created_at: new Date() },
        internal,
      );
    }

    const { body } = await agent.get('incoming_recommendations/').expectStatus(200);

    assert.deepEqual(
      body.recommendations.map((recommendation: { url: string }) => recommendation.url),
      ['https://kept.example/'],
    );
  });
});
