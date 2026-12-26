import assert from 'node:assert/strict';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const models = require('../../../core/server/models');

type Agent = {
  get(path: string): any;
  post(path: string): any;
  put(path: string): any;
  loginAsOwner(): Promise<void>;
  loginAsAuthor(): Promise<void>;
  loginAsContributor(): Promise<void>;
};

type Resource = 'posts' | 'pages';

describe('Role rules on post and page writes', function () {
  let owner: Agent;
  let author: Agent;
  let contributor: Agent;
  const ids = { owner: '', author: '', contributor: '' };

  const me = async (agent: Agent): Promise<string> =>
    (await agent.get('users/me/').expectStatus(200)).body.users[0].id;

  beforeAll(async function () {
    owner = await agentProvider.getAdminAPIAgent();
    author = await agentProvider.getAdminAPIAgent();
    contributor = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users');
    await owner.loginAsOwner();
    await author.loginAsAuthor();
    await contributor.loginAsContributor();
    ids.owner = await me(owner);
    ids.author = await me(author);
    ids.contributor = await me(contributor);
  });

  /** A draft the Owner wrote, with the given staff user as a second author */
  async function draftWith(resource: Resource, coAuthor: string) {
    const { body } = await owner
      .post(`${resource}/`)
      .body({
        [resource]: [{ title: 'A shared draft', authors: [{ id: ids.owner }, { id: coAuthor }] }],
      })
      .expectStatus(201);
    return body[resource][0];
  }

  const stored = (id: string) =>
    models.Post.findOne({ id, status: 'all' }, { withRelated: ['authors', 'tags'] });

  const authorIds = async (id: string): Promise<string[]> =>
    (await stored(id)).related('authors').map((each: { id: string }) => each.id);

  for (const resource of ['posts', 'pages'] as const) {
    const one = resource === 'posts' ? 'post' : 'page';

    const edit = (agent: Agent, draft: { id: string; updated_at: string }, fields: object) =>
      agent
        .put(`${resource}/${draft.id}/`)
        .body({ [resource]: [{ updated_at: draft.updated_at, ...fields }] });

    describe(`A Contributor on a ${one} they share`, function () {
      it('can edit the draft', async function () {
        const draft = await draftWith(resource, ids.contributor);

        await edit(contributor, draft, { title: 'Retitled' }).expectStatus(200);

        assert.equal((await stored(draft.id)).get('title'), 'Retitled');
      });

      it('cannot change its status', async function () {
        const draft = await draftWith(resource, ids.contributor);

        await edit(contributor, draft, { status: 'published' }).expectStatus(403);
        await edit(contributor, draft, { status: 'scheduled' }).expectStatus(403);

        assert.equal((await stored(draft.id)).get('status'), 'draft');
      });

      it('has its tags and authors left as they were', async function () {
        const draft = await draftWith(resource, ids.contributor);
        const name = `contributor tag for a ${one}`;

        await edit(contributor, draft, {
          tags: [{ name }],
          authors: [{ id: ids.owner }],
        }).expectStatus(200);

        assert.equal(await models.Tag.findOne({ name }), null);
        assert.deepEqual(await authorIds(draft.id), [ids.owner, ids.contributor]);
      });
    });

    describe(`An Author on a ${one} they share`, function () {
      it('can edit and publish it', async function () {
        const draft = await draftWith(resource, ids.author);

        await edit(author, draft, { title: 'Retitled', status: 'published' }).expectStatus(200);

        assert.equal((await stored(draft.id)).get('status'), 'published');
      });

      it('cannot change who can read it', async function () {
        const draft = await draftWith(resource, ids.author);

        await edit(author, draft, { visibility: 'paid' }).expectStatus(403);

        assert.equal((await stored(draft.id)).get('visibility'), 'public');
      });

      it('has its authors left as they were', async function () {
        const draft = await draftWith(resource, ids.author);

        await edit(author, draft, { authors: [{ id: ids.owner }] }).expectStatus(200);

        assert.deepEqual(await authorIds(draft.id), [ids.owner, ids.author]);
      });
    });
  }

  describe('Creating', function () {
    const create = (agent: Agent, resource: Resource, authorId: string, fields: object = {}) =>
      agent
        .post(`${resource}/`)
        .body({ [resource]: [{ title: 'A new one', authors: [{ id: authorId }], ...fields }] });

    it('lets a Contributor create a draft post of their own', async function () {
      await create(contributor, 'posts', ids.contributor).expectStatus(201);
      await create(contributor, 'posts', ids.contributor, { status: 'published' }).expectStatus(
        403,
      );
    });

    it('lets an Author create a post of their own', async function () {
      await create(author, 'posts', ids.author, { status: 'published' }).expectStatus(201);
    });

    it('keeps creating pages to Editors and above', async function () {
      await create(contributor, 'pages', ids.contributor).expectStatus(403);
      await create(author, 'pages', ids.author).expectStatus(403);
      await create(owner, 'pages', ids.owner).expectStatus(201);
    });
  });
});
