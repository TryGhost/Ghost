import assert from 'node:assert/strict';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const { mockMail, restore } = require('../../utils/e2e-framework-mock-manager');

// The fields the Admin API returns for a user, before any includes
const STAFF_FIELDS = [
  'accessibility',
  'bio',
  'bluesky',
  'comment_notifications',
  'cover_image',
  'created_at',
  'donation_notifications',
  'email',
  'facebook',
  'free_member_signup_notification',
  'gift_subscription_notifications',
  'id',
  'instagram',
  'last_seen',
  'linkedin',
  'location',
  'mastodon',
  'mention_notifications',
  'meta_description',
  'meta_title',
  'milestone_notifications',
  'name',
  'paid_subscription_canceled_notification',
  'paid_subscription_started_notification',
  'profile_image',
  'recommendation_notifications',
  'slug',
  'status',
  'threads',
  'tiktok',
  'tour',
  'twitter',
  'updated_at',
  'url',
  'website',
  'youtube',
];

const fieldsOf = (user: object) => Object.keys(user).sort();

type Agent = {
  get(path: string): any;
  post(path: string): any;
  put(path: string): any;
  loginAsOwner(): Promise<void>;
};

describe('User fields in Admin API responses', function () {
  describe('on posts and pages', function () {
    let agent: Agent;

    beforeAll(async function () {
      agent = await agentProvider.getAdminAPIAgent();
      await fixtureManager.init('posts');
      await agent.loginAsOwner();
    });

    for (const resource of ['posts', 'pages'] as const) {
      it(`returns ${resource} authors and the primary author with the staff fields`, async function () {
        const { body } = await agent.get(`${resource}/?include=authors&limit=1`).expectStatus(200);
        const [record] = body[resource];

        assert.deepEqual(fieldsOf(record.authors[0]), STAFF_FIELDS);
        assert.deepEqual(fieldsOf(record.primary_author), STAFF_FIELDS);
      });

      it(`returns ${resource} authors with their roles when asked`, async function () {
        const { body } = await agent
          .get(`${resource}/?include=authors,authors.roles&limit=1`)
          .expectStatus(200);
        const [record] = body[resource];

        assert.deepEqual(fieldsOf(record.authors[0]), [...STAFF_FIELDS, 'roles'].sort());
        assert.equal(typeof record.authors[0].roles[0].name, 'string');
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
        const { body: me } = await agent.get('users/me/').expectStatus(200);
        // Only the users endpoints work out a user's URL
        const { url, ...user } = me.users[0];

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

    it('returns the new owner with the staff fields', async function () {
      const { body } = await agent
        .post('authentication/setup')
        .body({ setup: [{ ...owner, blogTitle: 'A blog' }] })
        .expectStatus(201);

      assert.deepEqual(fieldsOf(body.users[0]), STAFF_FIELDS);
    });

    it('returns the updated owner with the staff fields', async function () {
      await fixtureManager.init('users');
      await agent.loginAsOwner();

      const { body } = await agent
        .put('authentication/setup')
        .body({ setup: [owner] })
        .expectStatus(200);

      assert.deepEqual(fieldsOf(body.users[0]), STAFF_FIELDS);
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
