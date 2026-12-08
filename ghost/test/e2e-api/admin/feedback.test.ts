import assert from 'node:assert/strict';
import ObjectId from 'bson-objectid';
import { beforeAll, describe, it } from 'vitest';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';
const models = require('../../../core/server/models');

describe('Feedback API', function () {
  let agent: Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;
  let postId: string;
  const feedbackIdsByScore = [ObjectId().toHexString(), ObjectId().toHexString()];

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users', 'posts', 'members');
    await agent.loginAsOwner();

    postId = fixtureManager.get('posts', 0).id;
    const memberIds = await models.Base.knex('members').orderBy('id').limit(2).pluck('id');
    const now = new Date();
    await models.Base.knex('members_feedback').insert(
      feedbackIdsByScore.map((id, score) => ({
        id,
        score,
        member_id: memberIds[score],
        post_id: postId,
        created_at: now,
        updated_at: now,
      })),
    );
  });

  it("lists a post's feedback with the given score", async function () {
    for (const score of [0, 1]) {
      const { body } = await agent.get(`feedback/${postId}/?score=${score}`).expectStatus(200);
      assert.deepEqual(
        body.feedback.map(({ id }: { id: string }) => id),
        [feedbackIdsByScore[score]],
      );
    }
  });

  it('rejects a score a member cannot give', async function () {
    for (const score of ['-1', '2', '1.5', 'abc', '']) {
      await agent.get(`feedback/${postId}/?score=${score}`).expectStatus(422);
    }
  });
});
