import assert from 'node:assert/strict';
import { z } from 'zod';
import { posts } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const models = require('../../../core/server/models');
const { markdownToLexical } = require('../../utils/fixtures/data-generator');

type Agent = {
  get(path: string): any;
  post(path: string): any;
  put(path: string): any;
  loginAsOwner(): Promise<void>;
};

// Post records are strict objects, so parsing a response fails on any post field missing from the
// record
const query = (include?: readonly string[], formats: readonly string[] = posts.FORMATS) =>
  `?formats=${formats.join(',')}${include ? `&include=${include.join(',')}` : ''}`;

describe('Post fields in Admin API responses', function () {
  let agent: Agent;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init(
      'posts',
      'newsletters',
      'members',
      'members:emails:failed',
      'redirects',
      'clicks',
      'feedback',
    );
    await agent.loginAsOwner();

    // No fixture sends a post with a newsletter, marks a post sent or limits one to tiers
    const post = fixtureManager.get('posts', 0);
    await models.Base.knex('posts')
      .where({ id: post.id })
      .update({ newsletter_id: fixtureManager.get('newsletters', 0).id });
    await models.Base.knex('posts')
      .where({ id: fixtureManager.get('emails', 0).post_id })
      .update({ status: 'sent' });
    const { body } = await agent.get('tiers/?filter=type:paid&limit=1').expectStatus(200);
    const { body: read } = await agent.get(`posts/${post.id}/`).expectStatus(200);
    await agent
      .put(`posts/${post.id}/`)
      .body({
        posts: [
          {
            visibility: 'tiers',
            tiers: [{ id: body.tiers[0].id }],
            updated_at: read.posts[0].updated_at,
          },
        ],
      })
      .expectStatus(200);
  });

  for (const include of [undefined, ...posts.INCLUDES.map((name) => [name]), [...posts.INCLUDES]]) {
    const named = include ? ` with ${include}` : '';

    it(`returns posts in every status as their record declares${named}`, async function () {
      const { body } = await agent.get(`posts/${query(include)}&limit=all`).expectStatus(200);
      const statuses = new Set(body.posts.map((post: { status: string }) => post.status));

      assert.deepEqual([...statuses].sort(), ['draft', 'published', 'scheduled', 'sent']);
      posts.responsesFor({ include }).browse.parse(body);
    });

    it(`returns a post as its record declares${named}`, async function () {
      const { id } = fixtureManager.get('posts', 0);
      const { body } = await agent.get(`posts/${id}/${query(include)}`).expectStatus(200);

      posts.responsesFor({ include }).read.parse(body);
    });
  }

  for (const format of posts.FORMATS) {
    it(`returns posts with the ${format} format as their record declares`, async function () {
      const { body } = await agent
        .get(`posts/${query(undefined, [format])}&limit=all`)
        .expectStatus(200);

      assert(body.posts.some((post: object) => Object.hasOwn(post, format)));
      posts.responses.browse.parse(body);
    });
  }

  it('returns a sent post, a post with a newsletter and a post limited to tiers as their record declares', async function () {
    const include = ['email', 'newsletter', 'tiers'];
    const { body } = await agent.get(`posts/${query(include)}&limit=all`).expectStatus(200);

    posts.responsesFor({ include }).browse.parse(body);
    assert(body.posts.some((post: { email: unknown }) => post.email));
    assert(body.posts.some((post: { newsletter: unknown }) => post.newsletter));
    assert(body.posts.some((post: { visibility: string }) => post.visibility === 'tiers'));
  });

  it('returns an added, an edited and a copied post, and its revisions, as their record declares', async function () {
    const include = ['post_revisions', 'post_revisions.author'];
    const { body: added } = await agent
      .post('posts/')
      .body({
        posts: [{ title: 'Email only', lexical: markdownToLexical('first'), email_only: true }],
      })
      .expectStatus(201);
    const [{ id, updated_at: updatedAt }] = added.posts;
    const { body: edited } = await agent
      .put(`posts/${id}/?save_revision=true`)
      .body({ posts: [{ lexical: markdownToLexical('second'), updated_at: updatedAt }] })
      .expectStatus(200);
    const { body: copied } = await agent.post(`posts/${id}/copy/`).expectStatus(201);
    const { body: revised } = await agent.get(`posts/${id}/${query(include)}`).expectStatus(200);

    posts.responses.add.parse(added);
    posts.responses.edit.parse(edited);
    posts.responses.copy.parse(copied);
    posts.responsesFor({ include }).read.parse(revised);
    assert.equal(added.posts[0].email_only, true);
    assert(revised.posts[0].post_revisions.length > 0);
  });

  it('returns the search index of posts with fields from the post record', async function () {
    const { body } = await agent.get('search-index/posts/').expectStatus(200);

    assert(body.posts.length > 0);
    z.strictObject({ posts: z.array(posts.record.partial()) }).parse(body);
  });
});
