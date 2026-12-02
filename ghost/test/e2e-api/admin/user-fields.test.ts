import assert from 'node:assert/strict';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const { mockMail, restore } = require('../../utils/e2e-framework-mock-manager');

type Agent = {
  get(path: string): any;
  post(path: string): any;
  put(path: string): any;
  loginAs(email: string, password: string): Promise<void>;
  loginAsOwner(): Promise<void>;
};

async function fetchUser(agent: Agent, id: string, query = '') {
  const { body } = await agent.get(`users/${id}/${query}`).expectStatus(200);
  return body.users[0];
}

describe('User fields in Admin API responses', function () {
  describe('on posts and pages', function () {
    let agent: Agent;

    beforeAll(async function () {
      agent = await agentProvider.getAdminAPIAgent();
      await fixtureManager.init('posts');
      await agent.loginAsOwner();
    });

    for (const resource of ['posts', 'pages'] as const) {
      it(`returns ${resource} authors and the primary author as the users endpoint returns them`, async function () {
        const { body } = await agent.get(`${resource}/?include=authors&limit=1`).expectStatus(200);
        const [record] = body[resource];

        assert.deepEqual(record.authors[0], await fetchUser(agent, record.authors[0].id));
        assert.deepEqual(record.primary_author, await fetchUser(agent, record.primary_author.id));
      });

      it(`returns ${resource} authors with their roles as the users endpoint returns them`, async function () {
        const { body } = await agent
          .get(`${resource}/?include=authors,authors.roles&limit=1`)
          .expectStatus(200);
        const [author] = body[resource][0].authors;

        assert.equal(typeof author.roles[0].name, 'string');
        assert.deepEqual(author, await fetchUser(agent, author.id, '?include=roles'));
      });

      it(`returns a revision author of ${resource} as the users endpoint returns that user`, async function () {
        const { body: added } = await agent
          .post(`${resource}/`)
          .body({ [resource]: [{ title: 'Revised', lexical: lexical('first') }] })
          .expectStatus(201);
        const [{ id, updated_at: updatedAt }] = added[resource];

        await agent
          .put(`${resource}/${id}/?save_revision=true`)
          .body({ [resource]: [{ lexical: lexical('second'), updated_at: updatedAt }] })
          .expectStatus(200);

        const { body } = await agent
          .get(`${resource}/${id}/?include=post_revisions,post_revisions.author`)
          .expectStatus(200);
        const revisions = body[resource][0].post_revisions;
        // Only the users endpoints work out a user's URL
        const { url, ...user } = await fetchUser(agent, 'me');

        assert(revisions.length > 0);
        for (const revision of revisions) {
          assert.deepEqual(revision.author, user);
        }
      });
    }
  });

  describe('on setup', function () {
    const owner = { name: 'Owner', email: 'setup-owner@example.com', password: 'thisissupersafe' };
    let agent: Agent;

    beforeAll(async function () {
      mockMail();
      // A fresh agent resets the database, so the site is not set up
      agent = await agentProvider.getAdminAPIAgent();
    });

    afterAll(function () {
      restore();
    });

    it('returns the new owner as the users endpoint returns that user', async function () {
      const { body } = await agent
        .post('authentication/setup')
        .body({ setup: [{ ...owner, blogTitle: 'A blog' }] })
        .expectStatus(201);
      await agent.loginAs(owner.email, owner.password);
      // Signing in sets last_seen
      const { last_seen: lastSeen, ...newOwner } = body.users[0];
      const { last_seen: lastSeenOnSignIn, ...user } = await fetchUser(agent, 'me');

      assert.equal(lastSeen, null);
      assert.equal(typeof lastSeenOnSignIn, 'string');
      assert.deepEqual(newOwner, user);
    });

    it('returns the updated owner as the users endpoint returns that user', async function () {
      const { body } = await agent
        .put('authentication/setup')
        .body({ setup: [owner] })
        .expectStatus(200);

      assert.deepEqual(body.users[0], await fetchUser(agent, 'me'));
    });
  });
});

function lexical(text: string) {
  return JSON.stringify({
    root: {
      children: [
        {
          children: [
            { detail: 0, format: 0, mode: 'normal', style: '', text, type: 'text', version: 1 },
          ],
          direction: 'ltr',
          format: '',
          indent: 0,
          type: 'paragraph',
          version: 1,
        },
      ],
      direction: 'ltr',
      format: '',
      indent: 0,
      type: 'root',
      version: 1,
    },
  });
}
