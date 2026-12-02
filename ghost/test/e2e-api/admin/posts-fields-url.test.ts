import assert from 'node:assert/strict';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';

// @ts-expect-error Module has no type declarations.
import models from '../../../core/server/models';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;

// An unpublished post's URL points at its preview or email page by uuid, so
// narrowing the response with `?fields=url` must still produce the full URL.
describe('Unpublished post URLs with ?fields=url', function () {
  let agent: Agent;
  let draftId: string;
  let sentId: string;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users');
    await agent.loginAsOwner();

    const context = { internal: true };
    const draft = await models.Post.add({ title: 'Fields draft', status: 'draft' }, { context });
    const sent = await models.Post.add(
      { title: 'Fields sent', status: 'sent', posts_meta: { email_only: true } },
      { context },
    );
    draftId = draft.id;
    sentId = sent.id;
  });

  async function fullUrl(id: string, path: string) {
    const { body } = await agent.get(`/posts/${id}/`).expectStatus(200);
    const [post] = body.posts;
    assert.ok(post.url.endsWith(`${path}${post.uuid}/`), `got ${post.url}`);
    return post.url;
  }

  it('reads a draft with the same url', async function () {
    const expected = await fullUrl(draftId, '/p/');

    const { body } = await agent.get(`/posts/${draftId}/?fields=url`).expectStatus(200);

    assert.equal(body.posts[0].url, expected);
    assert.equal(body.posts[0].uuid, undefined);
  });

  it('reads a sent email-only post with the same url', async function () {
    const expected = await fullUrl(sentId, '/email/');

    const { body } = await agent.get(`/posts/${sentId}/?fields=url`).expectStatus(200);

    assert.equal(body.posts[0].url, expected);
  });

  it('browses a draft with the same url', async function () {
    const expected = await fullUrl(draftId, '/p/');

    const { body } = await agent.get(`/posts/?fields=url&filter=id:'${draftId}'`).expectStatus(200);

    assert.deepEqual(body.posts, [{ url: expected }]);
  });
});
