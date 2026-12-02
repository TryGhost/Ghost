import assert from 'node:assert/strict';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';

// @ts-expect-error Module has no type declarations.
import models from '../../../core/server/models';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;

// An unpublished post's URL points at its preview or email page by uuid, so
// narrowing the response with `?fields=url` must still produce the full URL.
describe('Unpublished post URLs with ?fields=url', function () {
  let agent: Agent;
  const ids: Record<string, string> = {};

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users');
    await agent.loginAsOwner();

    const context = { internal: true };
    const draft = await models.Post.add({ title: 'Fields draft', status: 'draft' }, { context });
    const scheduled = await models.Post.add(
      {
        title: 'Fields scheduled',
        status: 'scheduled',
        published_at: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
      { context },
    );
    const sent = await models.Post.add(
      { title: 'Fields sent', status: 'sent', posts_meta: { email_only: true } },
      { context },
    );
    const page = await models.Post.add(
      { title: 'Fields page', status: 'draft', type: 'page' },
      { context },
    );
    ids.draft = draft.id;
    ids.scheduled = scheduled.id;
    ids.sent = sent.id;
    ids.page = page.id;
  });

  const cases = [
    { name: 'a draft post', key: 'draft', resource: 'posts', path: '/p/' },
    { name: 'a scheduled post', key: 'scheduled', resource: 'posts', path: '/p/' },
    { name: 'a sent email-only post', key: 'sent', resource: 'posts', path: '/email/' },
    { name: 'a draft page', key: 'page', resource: 'pages', path: '/p/' },
  ];

  for (const { name, key, resource, path } of cases) {
    describe(name, function () {
      let expected: string;

      beforeAll(async function () {
        const { body } = await agent.get(`/${resource}/${ids[key]}/`).expectStatus(200);
        const item = body[resource][0];
        expected = item.url;
        assert.ok(expected.endsWith(`${path}${item.uuid}/`), `got ${expected}`);
      });

      it('reads the same url with ?fields=url', async function () {
        const { body } = await agent.get(`/${resource}/${ids[key]}/?fields=url`).expectStatus(200);
        assert.equal(body[resource][0].url, expected);
        assert.equal(body[resource][0].uuid, undefined);
      });

      it('browses the same url with ?fields=url', async function () {
        const { body } = await agent
          .get(`/${resource}/?fields=url&filter=id:'${ids[key]}'`)
          .expectStatus(200);
        assert.deepEqual(body[resource], [{ url: expected }]);
      });
    });
  }
});
