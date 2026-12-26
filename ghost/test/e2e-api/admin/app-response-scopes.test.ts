import assert from 'node:assert/strict';
import {
  newsletters,
  pages,
  posts,
} from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';
import { generateTestAppKeys } from '../../utils/app-identity';
import { insertTestInstallation, issueTestAppToken } from '../../utils/app-installations';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';
import { addNewsletterAndTier } from '../../utils/post-relations';

const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');

// Apps get tokens from Better Auth's OAuth provider, so they work only under its engine
const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & {
  [method: string]: any;
};

type Resource = Record<string, unknown> & { id: string };

/**
 * The post and page fields each scope unlocks. Without the scope, a relation is still returned
 * with only its `id`, `name` and `slug`, and any other field is removed.
 */
const CONDITIONS = [
  { scope: 'tag:read', fields: ['tags', 'primary_tag'], relation: true },
  { scope: 'user:read', fields: ['authors', 'primary_author'], relation: true },
  { scope: 'product:read', fields: ['tiers'], relation: true },
  { scope: 'newsletter:read', fields: ['newsletter'], relation: true },
  { scope: 'post:read_stats', fields: ['count', 'sentiment'], relation: false },
] as const;

/** Returns a related record, or each one in a list, with only its `id`, `name` and `slug`. */
function identifyingFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(identifyingFields);
  }
  const { id, name, slug } = (value ?? {}) as Resource;
  return value && { id, name, slug };
}

// The Owner has every scope. An app with a field's scope receives the field as the Owner does, and
// an app without the scope never receives it.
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

    // No fixture has a post with a newsletter or a post limited to tiers
    await addNewsletterAndTier(ownerAgent, fixtureManager.get('posts', 0).id);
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

      for (const { scope, fields, relation } of CONDITIONS) {
        it(`returns the ${resource} fields ${scope} unlocks, ${asked}, only to an app with that scope`, async function () {
          const owner: Resource[] = (await getAsOwner(path))[resource];
          const withScope: Resource[] = (await getAs(['post:browse', scope], path))[resource];
          const withoutScope: Resource[] = (await getAs(['post:browse'], path))[resource];
          const returned = fields.filter((field) =>
            owner.some((item) => Object.hasOwn(item, field)),
          );

          if (resource === 'posts' && include) {
            assert.deepEqual(returned, fields, 'The Owner receives every field the scope unlocks');
          }
          assert.equal(withScope.length, owner.length);
          for (const [index, item] of withScope.entries()) {
            const ownerItem = owner[index] as Resource;
            assert.equal(item.id, ownerItem.id);
            for (const field of returned) {
              if (field === 'tiers') {
                // An app never reads a tier's Stripe price IDs
                const withoutPriceIds = (ownerItem.tiers as Record<string, unknown>[]).map(
                  ({ monthly_price_id: _monthly, yearly_price_id: _yearly, ...tier }) => tier,
                );
                assert.deepEqual(item.tiers, withoutPriceIds, `${item.id} tiers`);
              } else if (field === 'authors' || field === 'primary_author') {
                // An app receives a staff user as the public author record, so compare only ids
                const ids = (users: unknown) =>
                  [users].flat().map((user) => (user as Resource | null)?.id);
                assert.deepEqual(ids(item[field]), ids(ownerItem[field]), `${item.id} ${field}`);
              } else {
                assert.deepEqual(item[field], ownerItem[field], `${item.id} ${field}`);
              }
            }
          }
          assert.equal(withoutScope.length, owner.length);
          for (const [index, item] of withoutScope.entries()) {
            assert.equal(item.id, (owner[index] as Resource).id);
            for (const field of fields) {
              if (relation && Object.hasOwn(owner[index] as Resource, field)) {
                const ownerField = (owner[index] as Resource)[field];
                assert.deepEqual(item[field], identifyingFields(ownerField), `${item.id} ${field}`);
              } else if (!relation) {
                assert(!Object.hasOwn(item, field), `${item.id} has ${field}`);
              }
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

  it("returns an email's id, post_id and status to any app, and its counts only with post:read_stats", async function () {
    const path = `posts/${fixtureManager.get('emails', 0).post_id}/?include=email`;
    const [owner] = (await getAsOwner(path)).posts;
    const [post] = (await getAs(['post:read'], path)).posts;
    const [withStats] = (await getAs(['post:read', 'post:read_stats'], path)).posts;

    assert.equal(typeof owner.email.subject, 'string');
    assert.equal(typeof owner.email_segment, 'string');
    assert.deepEqual(post.email, {
      id: owner.email.id,
      post_id: owner.email.post_id,
      status: owner.email.status,
    });
    assert.equal(withStats.email.email_count, owner.email.email_count);
    assert.equal(withStats.email.status, owner.email.status);
    for (const field of ['subject', 'recipient_filter', 'error_data', 'html']) {
      assert(!Object.hasOwn(withStats.email, field), field);
    }
    assert(!Object.hasOwn(withStats, 'email_segment'));
    assert.equal(withStats.email_subject, owner.email_subject);
  });

  for (const [resource, scope, link, column] of [
    ['tags', 'tag:browse', 'posts_tags', 'tag_id'],
    ['users', 'user:browse', 'posts_authors', 'author_id'],
  ] as const) {
    it(`counts only the published posts of ${resource} for an app without post:browse`, async function () {
      const path = `${resource}/?limit=all&include=count.posts`;
      const counts = (items: Resource[]) =>
        items.map(({ id, count }) => [id, (count as { posts: number }).posts]);
      const published = async (id: string) => {
        const [row] = await knex()('posts')
          .join(link, 'posts.id', `${link}.post_id`)
          .where({ [`${link}.${column}`]: id, 'posts.type': 'post', 'posts.status': 'published' })
          .countDistinct({ count: 'posts.id' });
        return Number(row.count);
      };

      const owner: Resource[] = (await getAsOwner(path))[resource];
      const withBrowse: Resource[] = (await getAs([scope, 'post:browse'], path))[resource];
      const withoutBrowse: Resource[] = (await getAs([scope], path))[resource];
      const expected = await Promise.all(owner.map(async ({ id }) => [id, await published(id)]));

      assert.deepEqual(counts(withBrowse), counts(owner));
      assert.deepEqual(counts(withoutBrowse), expected);
      assert.notDeepEqual(expected, counts(owner), 'The fixtures include a draft or a page');
    });
  }

  it("returns a newsletter's member counts only to an app with post:read_stats", async function () {
    const path = `newsletters/?include=${newsletters.INCLUDES}`;
    const withoutScope = (await getAs(['newsletter:browse'], path)).newsletters;
    const withScope = (await getAs(['newsletter:browse', 'post:read_stats'], path)).newsletters;

    assert(withoutScope.length > 0);
    for (const newsletter of withoutScope) {
      assert.deepEqual(Object.keys(newsletter.count), ['posts']);
    }
    for (const newsletter of withScope) {
      assert.deepEqual(Object.keys(newsletter.count).sort(), [
        'active_members',
        'members',
        'posts',
      ]);
    }
  });
});
