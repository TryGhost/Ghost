import { fixtureManager } from './e2e-framework';

const models = require('../../core/server/models');

type Agent = { get(path: string): any; put(path: string): any };

/**
 * Gives a post the first fixture newsletter and limits it to a paid tier. No post fixture has a
 * newsletter or tiers.
 */
export async function addNewsletterAndTier(agent: Agent, postId: string) {
  await models.Base.knex('posts')
    .where({ id: postId })
    .update({ newsletter_id: fixtureManager.get('newsletters', 0).id });
  const { body: paid } = await agent.get('tiers/?filter=type:paid&limit=1').expectStatus(200);
  const { body: read } = await agent.get(`posts/${postId}/`).expectStatus(200);
  await agent
    .put(`posts/${postId}/`)
    .body({
      posts: [
        {
          visibility: 'tiers',
          tiers: [{ id: paid.tiers[0].id }],
          updated_at: read.posts[0].updated_at,
        },
      ],
    })
    .expectStatus(200);
}
