import assert from 'node:assert/strict';
import {
  newsletters,
  pages,
  posts,
} from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';
import { generateTestAppKeys } from '../../utils/app-identity';
import { insertTestInstallation, issueTestAppToken } from '../../utils/app-installations';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');

// Apps get tokens from Better Auth's OAuth provider, so they work only under its engine
const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & {
  [method: string]: any;
};

type Resource = Record<string, unknown> & { id: string };

/** The fields of a post or page each scope opens. */
const CONDITIONS = [
  { scope: 'tag:browse', fields: ['tags', 'primary_tag'] },
  { scope: 'product:browse', fields: ['tiers'] },
  { scope: 'newsletter:browse', fields: ['newsletter'] },
  { scope: 'post:read_stats', fields: ['email', 'count', 'sentiment'] },
] as const;

// The Owner holds every scope, so an app holding a field's scope receives the field as the Owner
// does, and an app without it never receives it
describe.skipIf(!isBetterAuth)('What an app reads depends on its scopes', function () {
  let agent: Agent;
  let ownerAgent: Agent;
  const knex = () => models.Base.knex;

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    ownerAgent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init(
      'users',
      'posts',
      'newsletters',
      'members',
      'members:emails',
      'redirects',
      'clicks',
      'feedback',
    );
    await ownerAgent.loginAsOwner();

    // No fixture sends a post with a newsletter or limits one to tiers
    const post = fixtureManager.get('posts', 0);
    await knex()('posts')
      .where({ id: post.id })
      .update({ newsletter_id: fixtureManager.get('newsletters', 0).id });
    const { body: tiers } = await ownerAgent
      .get('tiers/?filter=type:paid&limit=1')
      .expectStatus(200);
    const { body: read } = await ownerAgent.get(`posts/${post.id}/`).expectStatus(200);
    await ownerAgent
      .put(`posts/${post.id}/`)
      .body({
        posts: [
          {
            visibility: 'tiers',
            tiers: [{ id: tiers.tiers[0].id }],
            updated_at: read.posts[0].updated_at,
          },
        ],
      })
      .expectStatus(200);
  });

  afterAll(async function () {
    await knex()('oauth_access_tokens').del();
    await knex()('oauth_clients').del();
    await knex()('app_installation_manifests').del();
    await knex()('app_installations').del();
    await knex()('user_sessions').del();
  });

  async function getAs(scopes: string[], path: string) {
    const keys = await generateTestAppKeys();
    const installationId = await insertTestInstallation(knex(), { scopes, keys });
    const { token } = await issueTestAppToken(knex(), {
      installationId,
      userId: fixtureManager.get('users', 0).id,
      clientScopes: scopes,
    });
    agent.clearCookies();
    const { body } = await agent
      .get(path)
      .header('Authorization', `Bearer ${token}`)
      .expectStatus(200);
    return body;
  }

  async function getAsOwner(path: string) {
    const { body } = await ownerAgent.get(path).expectStatus(200);
    return body;
  }

  for (const [resource, contract] of [
    ['posts', posts],
    ['pages', pages],
  ] as const) {
    for (const include of [undefined, contract.INCLUDES]) {
      const path = `${resource}/?limit=all${include ? `&include=${include}` : ''}`;
      const asked = include ? 'asked for with include' : 'included by default';

      for (const { scope, fields } of CONDITIONS) {
        it(`returns ${resource} the fields ${scope} opens, ${asked}, only to an app holding it`, async function () {
          const owner: Resource[] = (await getAsOwner(path))[resource];
          const held: Resource[] = (await getAs(['post:browse', scope], path))[resource];
          const lacking: Resource[] = (await getAs(['post:browse'], path))[resource];
          const returned = fields.filter((field) =>
            owner.some((item) => Object.hasOwn(item, field)),
          );

          if (resource === 'posts' && include) {
            assert.deepEqual(returned, fields, 'The Owner receives every field the scope opens');
          }
          assert.equal(held.length, owner.length);
          for (const [index, item] of held.entries()) {
            const ownerItem = owner[index] as Resource;
            assert.equal(item.id, ownerItem.id);
            for (const field of returned) {
              if (field === 'email') {
                assert.equal(item.email === null, ownerItem.email === null);
              } else if (field === 'tiers') {
                // An app never reads a tier's Stripe price IDs
                const withoutPriceIds = (ownerItem.tiers as Record<string, unknown>[]).map(
                  ({ monthly_price_id: _monthly, yearly_price_id: _yearly, ...tier }) => tier,
                );
                assert.deepEqual(item.tiers, withoutPriceIds, `${item.id} tiers`);
              } else {
                assert.deepEqual(item[field], ownerItem[field], `${item.id} ${field}`);
              }
            }
          }
          for (const item of lacking) {
            for (const field of fields) {
              assert(!Object.hasOwn(item, field), `${item.id} has ${field}`);
            }
          }
        });
      }
    }
  }

  it('returns posts with real member counts and feedback', async function () {
    const body = await getAs(
      ['post:browse', 'post:read_stats'],
      `posts/?limit=all&include=${posts.INCLUDES}`,
    );
    const total = (name: string) =>
      body.posts.reduce(
        (sum: number, post: { count: Record<string, number> }) => sum + post.count[name],
        0,
      );

    for (const name of ['clicks', 'signups', 'paid_conversions', 'positive_feedback']) {
      assert(total(name) > 0, name);
    }
    assert(body.posts.some((post: { sentiment: number }) => post.sentiment > 0));
  });

  it('returns an app how a post’s email went, never who it went to or what it said', async function () {
    const path = `posts/${fixtureManager.get('emails', 0).post_id}/?include=email`;
    const [owner] = (await getAsOwner(path)).posts;
    const [post] = (await getAs(['post:read', 'post:read_stats'], path)).posts;

    assert.equal(typeof owner.email.subject, 'string');
    assert.equal(typeof owner.email_segment, 'string');
    assert.equal(post.email.email_count, owner.email.email_count);
    assert.equal(post.email.status, owner.email.status);
    for (const field of ['id', 'subject', 'recipient_filter', 'error_data', 'html']) {
      assert(!Object.hasOwn(post.email, field), field);
    }
    assert(!Object.hasOwn(post, 'email_segment'));
    assert(Object.hasOwn(post, 'email_subject'));
    assert.equal(post.email_subject, owner.email_subject);
  });

  it("returns a newsletter's member counts only to an app holding post:read_stats", async function () {
    const path = `newsletters/?include=${newsletters.INCLUDES}`;
    const lacking = (await getAs(['newsletter:browse'], path)).newsletters;
    const held = (await getAs(['newsletter:browse', 'post:read_stats'], path)).newsletters;

    assert(lacking.length > 0);
    for (const newsletter of lacking) {
      assert.deepEqual(Object.keys(newsletter.count), ['posts']);
    }
    for (const newsletter of held) {
      assert.deepEqual(Object.keys(newsletter.count).sort(), [
        'active_members',
        'members',
        'posts',
      ]);
    }
  });
});
