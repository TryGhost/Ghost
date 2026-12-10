import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import moment from 'moment';
import { beforeAll } from 'vitest';

const testUtils = require('../../utils');
const config = require('../../../core/shared/config');
const membersService = require('../../../core/server/services/members');
const signingKeys = require('../../../core/server/services/signing-keys').default;
const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');

// Nothing Ghost serves mints a token for the site's origin, so it is signed here as Ghost would
async function membersToken(email: string): Promise<string> {
  const { privateKey, kid, legacy } = await signingKeys.service
    .forPurpose('members')
    .getSigningKey();
  const { issuer } = await membersService.api.getPublicConfig();
  return jwt.sign({ sub: email }, privateKey, {
    keyid: kid,
    algorithm: 'RS512',
    allowInsecureKeySizes: legacy,
    audience: new URL(config.get('url')).origin,
    issuer,
    expiresIn: '5m',
  });
}

describe('Content API with a members token', function () {
  let agent: any;
  let token: string;
  const slug = 'members-token-gated-post';

  beforeAll(async function () {
    agent = await agentProvider.getContentAPIAgent();
    await fixtureManager.init('api_keys');

    await testUtils.fixtures.insertPosts([
      testUtils.DataGenerator.forKnex.createPost({
        slug,
        visibility: 'members',
        status: 'published',
        published_at: moment().toDate(),
        lexical: testUtils.DataGenerator.markdownToLexical('Members only body'),
      }),
    ]);

    token = await membersToken('member1@test.com');
  });

  async function readGatedPost(authorization?: string) {
    const request = agent.get(`posts/slug/${slug}/?formats=html`);
    if (authorization) {
      request.header('Authorization', authorization);
    }
    const { body } = await request.expectStatus(200);
    return body.posts[0];
  }

  describe('without a Content API key', function () {
    it('refuses an anonymous reader', async function () {
      await agent.get('posts/').expectStatus(403);
    });

    it('lets a signed-in member read the gated post', async function () {
      const post = await readGatedPost(`GhostMembers ${token}`);

      assert.equal(post.access, true);
      assert.match(post.html, /Members only body/);
    });
  });

  describe('beside a Content API key', function () {
    beforeAll(async function () {
      await agent.authenticate();
    });

    it('gates the post for an anonymous reader', async function () {
      const post = await readGatedPost();

      assert.equal(post.access, false);
      assert.equal(post.html, '');
    });

    it('lets a signed-in member read the gated post', async function () {
      const post = await readGatedPost(`GhostMembers ${token}`);

      assert.equal(post.access, true);
      assert.match(post.html, /Members only body/);
    });

    it('lets a signed-in member browse posts', async function () {
      const { body } = await agent
        .get('posts/')
        .header('Authorization', `GhostMembers ${token}`)
        .expectStatus(200);

      assert.ok(body.posts.some((post: { slug: string }) => post.slug === slug));
    });
  });
});
