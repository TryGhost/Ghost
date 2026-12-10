import assert from 'node:assert/strict';
import { z } from 'zod';
import {
  browseResponse,
  resourceResponse,
} from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts';
import {
  emails,
  newsletters,
  pages,
  posts,
  site,
  slugs,
  tags,
  tiers,
} from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';
import {
  authors,
  tiers as contentTiers,
} from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/content';
import { generateTestAppKeys } from '../../utils/app-identity';
import { insertTestInstallation, issueTestAppToken } from '../../utils/app-installations';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');
const { markdownToLexical } = require('../../utils/fixtures/data-generator');

// Apps get tokens from Better Auth's OAuth provider, so they work only under its engine
const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & {
  [method: string]: any;
};

// Records and envelopes are strict objects, so parsing fails on any field or root key an app
// should not receive
describe.skipIf(!isBetterAuth)('Response fields for an app acting for the Owner', function () {
  let agent: Agent;
  const knex = () => models.Base.knex;

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users', 'posts', 'members', 'newsletters');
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

  it('lists staff as public author records', async function () {
    const body = await getAs(['user:browse'], 'users/?include=count.posts,roles');

    assert(body.users.length > 1);
    browseResponse('users', authors.recordFor(authors.INCLUDES)).parse(body);
  });

  it('reads a staff user by id and by slug as the public author record', async function () {
    const { id, slug } = await knex()('users')
      .where({ id: fixtureManager.get('users', 0).id })
      .first('id', 'slug');

    for (const path of [`users/${id}/`, `users/slug/${slug}/`]) {
      resourceResponse('users', authors.record).parse(await getAs(['user:read'], path));
    }
  });

  it('returns tags as the Admin API tag record', async function () {
    const body = await getAs(['tag:browse'], 'tags/?include=count.posts');

    assert(body.tags.length > 0);
    tags.responsesFor({ include: ['count.posts'] }).browse.parse(body);
  });

  it('returns tiers as the tier record', async function () {
    const body = await getAs(['product:browse'], 'tiers/?include=requirements');

    assert(body.tiers.length > 1);
    tiers.responsesFor({ include: ['requirements'] }).browse.parse(body);
  });

  it('reads a tier by id as the tier record', async function () {
    const { id } = await knex()('products').where({ type: 'paid' }).first('id');

    tiers.responses.read.parse(await getAs(['product:read'], `tiers/${id}/`));
  });

  it("returns a post's tiers without their Stripe price IDs", async function () {
    await agent.loginAsOwner();
    const { body: paid } = await agent.get('tiers/?filter=type:paid&limit=1').expectStatus(200);
    const { body: added } = await agent
      .post('posts/')
      .body({
        posts: [{ title: 'Tiered', visibility: 'tiers', tiers: [{ id: paid.tiers[0].id }] }],
      })
      .expectStatus(201);

    const body = await getAs(
      ['post:read', 'product:read'],
      `posts/${added.posts[0].id}/?include=tiers`,
    );

    // Strict, so it fails on a price ID and on any field of the tier that is missing
    const withoutPriceIds = contentTiers.postTierRecord.omit({
      monthly_price_id: true,
      yearly_price_id: true,
    });

    assert.equal(body.posts[0].tiers.length, 1);
    for (const tier of body.posts[0].tiers) {
      withoutPriceIds.parse(tier);
    }
  });

  it('returns newsletters as the Admin API newsletter record', async function () {
    const body = await getAs(
      ['newsletter:browse', 'post:read_stats'],
      `newsletters/?include=${newsletters.INCLUDES}`,
    );

    assert(body.newsletters.length > 1);
    newsletters.responsesFor({ include: newsletters.INCLUDES }).browse.parse(body);
  });

  it('reads a newsletter by id as the Admin API newsletter record', async function () {
    const { id } = await knex()('newsletters').first('id');

    newsletters.responses.read.parse(await getAs(['newsletter:read'], `newsletters/${id}/`));
  });

  it('returns a generated slug as the slug record', async function () {
    slugs.responses.generate.parse(await getAs(['slug:generate'], 'slugs/post/a post title/'));
  });

  it('returns the site as the site record', async function () {
    site.responses.read.parse(await getAs([], 'site/'));
  });

  it("returns a post's authors as public author records and its tags as Admin API tag records", async function () {
    const body = await getAs(
      ['post:browse', 'tag:read', 'user:read'],
      'posts/?include=authors,authors.roles,tags&limit=all',
    );

    assert(body.posts.length > 0);
    for (const post of body.posts) {
      z.array(authors.record).parse(post.authors);
      authors.record.parse(post.primary_author);
      z.array(tags.record).parse(post.tags);
    }
  });

  for (const [resource, contract] of [
    ['posts', posts],
    ['pages', pages],
  ] as const) {
    it(`returns ${resource} as their record declares to an app with every scope, with each user as a public author record`, async function () {
      await agent.loginAsOwner();
      const { body: added } = await agent
        .post(`${resource}/`)
        .body({ [resource]: [{ title: 'Revised', lexical: markdownToLexical('first') }] })
        .expectStatus(201);
      const [{ id, updated_at: updatedAt }] = added[resource];
      await agent
        .put(`${resource}/${id}/?save_revision=true`)
        .body({ [resource]: [{ lexical: markdownToLexical('second'), updated_at: updatedAt }] })
        .expectStatus(200);

      const body = await getAs(
        [
          'post:read',
          'tag:read',
          'user:read',
          'product:read',
          'newsletter:read',
          'post:read_stats',
        ],
        `${resource}/${id}/?formats=${contract.FORMATS}&include=${contract.INCLUDES}`,
      );
      const author = authors.record;
      const tier = contentTiers.postTierRecord.omit({
        monthly_price_id: true,
        yearly_price_id: true,
      });
      const record: z.ZodObject = contract.recordFor(contract.INCLUDES).extend({
        authors: z.array(author),
        primary_author: author,
        tiers: z.array(tier),
        post_revisions: z.array(
          posts.revisionRecord.extend({ author: author.omit({ url: true }) }),
        ),
      });

      assert(body[resource][0].post_revisions.length > 0);
      resourceResponse(
        resource,
        // An app receives an email's status and delivery counts, never its recipients or content
        'email' in record.shape
          ? record.omit({ email_segment: true }).extend({
              email: emails.emailStatus.extend(emails.emailDelivery.shape).nullable(),
            })
          : record,
      ).parse(body);
    });
  }

  it('returns staff the Admin API user record', async function () {
    await agent.loginAsOwner();
    const { body } = await agent.get('posts/?include=authors&limit=1').expectStatus(200);

    assert.equal(typeof body.posts[0].authors[0].email, 'string');
  });
});
