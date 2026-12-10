import assert from 'node:assert/strict';
import _ from 'lodash';
import { resourceResponse } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts';
import { users } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const { mockMail, restore } = require('../../utils/e2e-framework-mock-manager');

type Agent = {
  get(path: string): any;
  post(path: string): any;
  put(path: string): any;
  loginAs(email: string, password: string): Promise<void>;
  loginAsOwner(): Promise<void>;
  useStaffTokenForOwner(): Promise<void>;
  useZapierAdminAPIKey(): Promise<void>;
};

// Parsing checks that the response has every field the record declares. A field the record
// doesn't declare is removed from the response, so the parse can't catch one
async function fetchUser(agent: Agent, id: string, include: string[] = []) {
  const query = include.length ? `?include=${include.join(',')}` : '';
  const { body } = await agent.get(`users/${id}/${query}`).expectStatus(200);
  users.responsesFor({ include }).read.parse(body);
  return body.users[0];
}

function assertHidesPrivateFields(user: object) {
  for (const field of ['password', 'visibility', 'locale']) {
    assert.equal(Object.hasOwn(user, field), false, field);
  }
}

function assertSameUser(actual: object, expected: object) {
  assertHidesPrivateFields(actual);
  assertHidesPrivateFields(expected);
  assert.deepEqual(actual, expected);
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

        assertSameUser(record.authors[0], await fetchUser(agent, record.authors[0].id));
        assertSameUser(record.primary_author, await fetchUser(agent, record.primary_author.id));
      });

      it(`returns ${resource} authors with their roles as the users endpoint returns them`, async function () {
        const { body } = await agent
          .get(`${resource}/?include=authors,authors.roles&limit=1`)
          .expectStatus(200);
        const [author] = body[resource][0].authors;

        assert.equal(typeof author.roles[0].name, 'string');
        assertSameUser(author, await fetchUser(agent, author.id, ['roles']));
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
          assertSameUser(revision.author, user);
        }
      });
    }
  });

  describe('on the users endpoint', function () {
    let agent: Agent;

    beforeAll(async function () {
      agent = await agentProvider.getAdminAPIAgent();
      await fixtureManager.init('users');
      await agent.loginAsOwner();
    });

    for (const include of [[], [...users.INCLUDES]]) {
      it(`returns users as their record declares${include.length ? ` with ${include}` : ''}`, async function () {
        const query = include.length ? `?include=${include.join(',')}` : '';
        const { body } = await agent.get(`users/${query}`).expectStatus(200);

        users.responsesFor({ include }).browse.parse(body);
        assert(body.users.length > 1);
        for (const user of body.users) {
          assertHidesPrivateFields(user);
        }
      });
    }
  });

  // Both have unlimited scopes, so they hold user:read_private. The user records are strict
  // objects, so parsing fails if any of a user's private details is missing.
  describe('for a staff token and an integration key', function () {
    let agent: Agent;

    beforeAll(async function () {
      agent = await agentProvider.getAdminAPIAgent();
      await fixtureManager.init('posts', 'users', 'integrations', 'api_keys');
    });

    for (const [caller, use] of [
      ['a staff token', (each: Agent) => each.useStaffTokenForOwner()],
      ['an integration key', (each: Agent) => each.useZapierAdminAPIKey()],
    ] as const) {
      it(`returns ${caller} staff users with their private details, on the users endpoint and as a post's authors`, async function () {
        await use(agent);
        const include = ['roles'];
        const { body } = await agent.get('users/?include=roles').expectStatus(200);
        const { body: posts } = await agent
          .get('posts/?include=authors,authors.roles&limit=1')
          .expectStatus(200);

        users.responsesFor({ include }).browse.parse(body);
        for (const author of posts.posts[0].authors) {
          users.recordFor(include).parse(author);
        }
      });
    }
  });

  describe('on setup', function () {
    const owner = { name: 'Owner', email: 'setup-owner@example.com', password: 'thisissupersafe' };
    let agent: Agent;
    let setupBody: { users: Record<string, unknown>[] };

    beforeAll(async function () {
      mockMail();
      // A fresh agent resets the database, so the site is not set up
      agent = await agentProvider.getAdminAPIAgent();
      ({ body: setupBody } = await agent
        .post('authentication/setup')
        .body({ setup: [{ ...owner, blogTitle: 'A blog' }] })
        .expectStatus(201));
      await agent.loginAs(owner.email, owner.password);
    });

    afterAll(function () {
      restore();
    });

    it('returns the new owner as the users endpoint returns that user', async function () {
      const newOwner = setupBody.users[0];
      const user = await fetchUser(agent, 'me');
      // Signing in sets last_seen, which changes updated_at
      const signedIn = ['last_seen', 'updated_at'];

      resourceResponse('users', users.record).parse(setupBody);
      assertHidesPrivateFields(newOwner);
      assertHidesPrivateFields(user);
      assert.equal(newOwner.last_seen, null);
      assert.equal(typeof user.last_seen, 'string');
      assert.deepEqual(_.omit(newOwner, signedIn), _.omit(user, signedIn));
    });

    it('returns the updated owner as the users endpoint returns that user', async function () {
      const { body } = await agent
        .put('authentication/setup')
        .body({ setup: [owner] })
        .expectStatus(200);

      assertSameUser(body.users[0], await fetchUser(agent, 'me'));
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
