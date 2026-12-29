import assert from 'node:assert/strict';
import { beforeAll } from 'vitest';

const { agentProvider, fixtureManager, mockManager } = require('../../utils/e2e-framework');

const ALL = 'status:free,status:-free';
const paragraph = (text: string) => ({
  children: [
    { detail: 0, format: 0, mode: 'normal', style: '', text, type: 'extended-text', version: 1 },
  ],
  direction: 'ltr',
  format: '',
  indent: 0,
  type: 'paragraph',
  version: 1,
});
const lexical = JSON.stringify({
  root: {
    children: [
      paragraph('GOLD_PREVIEW'),
      {
        type: 'html',
        version: 1,
        html: '<p>PAID_CARD</p>',
        visibility: {
          web: { nonMember: false, memberSegment: 'status:-free' },
          email: { memberSegment: ALL },
        },
      },
      { type: 'paywall', version: 1 },
      paragraph('GOLD_TAIL'),
      { type: 'email', version: 1, html: '<p>EMAIL_ONLY</p>' },
    ],
    direction: 'ltr',
    format: '',
    indent: 0,
    type: 'root',
    version: 1,
  },
});

/**
 * Under `contentApiMemberReads`, a client signs a member in through the
 * Members API, mints a content token from the session and reads posts from the
 * Content API with `Authorization: GhostMembers <token>`. Everything is set up
 * and observed through the Admin, Members and Content APIs.
 */
describe('Content API member reads', function () {
  let adminAgent: any;
  let membersAgent: any;
  let contentAPIAgent: any;
  let goldTierId: string;
  const slug = 'member-reads-gold-letter';

  async function signIn(email: string) {
    const agent = membersAgent.duplicate();
    await agent.loginAs(email);
    return agent;
  }

  async function contentToken(agent: any) {
    const res = await agent.get('/api/session/content-token/').expectStatus(200);
    return res.text as string;
  }

  function read(token?: string) {
    const request = contentAPIAgent.get(`posts/slug/${slug}/?formats=lexical`);
    return token === undefined ? request : request.header('Authorization', `GhostMembers ${token}`);
  }

  async function memberId(email: string) {
    const { body } = await adminAgent
      .get(`members/?filter=${encodeURIComponent(`email:'${email}'`)}`)
      .expectStatus(200);
    return body.members[0].id;
  }

  beforeAll(async function () {
    ({ adminAgent, membersAgent, contentAPIAgent } = await agentProvider.getAgentsForMembers());
    await fixtureManager.init('api_keys');
    await adminAgent.loginAsOwner();
    await contentAPIAgent.authenticate();

    const { body } = await adminAgent
      .post('tiers/')
      .body({ tiers: [{ name: 'Gold', monthly_price: 500, yearly_price: 5000, currency: 'usd' }] })
      .expectStatus(201);
    goldTierId = body.tiers[0].id;

    await adminAgent
      .post('pages/')
      .body({
        pages: [
          {
            title: 'Gold page',
            slug: `${slug}-page`,
            lexical,
            status: 'published',
            visibility: 'tiers',
            tiers: [{ id: goldTierId }],
          },
        ],
      })
      .expectStatus(201);
    await adminAgent
      .post('posts/')
      .body({
        posts: [
          {
            title: 'Gold letter',
            slug,
            lexical,
            status: 'published',
            visibility: 'tiers',
            tiers: [{ id: goldTierId }],
          },
        ],
      })
      .expectStatus(201);
    for (const email of [
      'gold-reader@example.com',
      'downgraded@example.com',
      'signed-out@example.com',
    ]) {
      await adminAgent
        .post('members/')
        .body({ members: [{ email, tiers: [{ id: goldTierId }] }] })
        .expectStatus(201);
    }
  });

  afterEach(function () {
    mockManager.restore();
  });

  it('gives a member with the tier the whole post as gated Lexical, privately', async function () {
    const token = await contentToken(await signIn('gold-reader@example.com'));

    const res = await read(token).expectStatus(200);
    const post = res.body.posts[0];

    assert.equal(post.content_access, 'full');
    assert.match(post.lexical, /GOLD_PREVIEW.*PAID_CARD.*GOLD_TAIL/s);
    assert.doesNotMatch(post.lexical, /EMAIL_ONLY|"paywall"/);
    assert.equal(res.headers['cache-control'], 'private, no-store');
    assert.match(res.headers.vary, /Authorization/);
  });

  it('gives a guest and a free member the preview, without the paid card', async function () {
    const guest = (await read().expectStatus(200)).body.posts[0];
    const freeToken = await contentToken(await signIn('free-reader@example.com'));
    const free = (await read(freeToken).expectStatus(200)).body.posts[0];

    for (const post of [guest, free]) {
      assert.equal(post.content_access, 'preview');
      assert.match(post.lexical, /GOLD_PREVIEW/);
      assert.doesNotMatch(post.lexical, /PAID_CARD|GOLD_TAIL|EMAIL_ONLY/);
    }
  });

  it('gates pages on the member tiers as well', async function () {
    const readPage = async (email: string) => {
      const token = await contentToken(await signIn(email));
      const res = await contentAPIAgent
        .get(`pages/slug/${slug}-page/?formats=lexical`)
        .header('Authorization', `GhostMembers ${token}`)
        .expectStatus(200);
      return res.body.pages[0];
    };

    const gold = await readPage('gold-reader@example.com');
    assert.equal(gold.content_access, 'full');
    assert.match(gold.lexical, /GOLD_TAIL/);

    const free = await readPage('free-reader@example.com');
    assert.equal(free.content_access, 'preview');
    assert.doesNotMatch(free.lexical, /PAID_CARD|GOLD_TAIL/);
  });

  it('checks the token on routes without gated content', async function () {
    const token = await contentToken(await signIn('gold-reader@example.com'));

    const res = await contentAPIAgent
      .get('tags/')
      .header('Authorization', `GhostMembers ${token}`)
      .expectStatus(200);
    assert.equal(res.headers['cache-control'], 'private, no-store');

    const refused = await contentAPIAgent
      .get('tags/')
      .header('Authorization', 'GhostMembers not-a-jwt')
      .expectStatus(401);
    assert.equal(refused.body.errors[0].code, 'MEMBER_TOKEN_INVALID');
  });

  it('never returns a body in a list', async function () {
    const token = await contentToken(await signIn('gold-reader@example.com'));

    const res = await contentAPIAgent
      .get('posts/?formats=lexical&limit=all')
      .header('Authorization', `GhostMembers ${token}`)
      .expectStatus(200);
    const post = res.body.posts.find((p: any) => p.slug === slug);

    assert.equal(post.content_access, 'full');
    assert.equal(Object.hasOwn(post, 'lexical'), false);
  });

  it('applies a downgrade on the next request with the same token', async function () {
    const token = await contentToken(await signIn('downgraded@example.com'));
    assert.equal((await read(token).expectStatus(200)).body.posts[0].content_access, 'full');

    await adminAgent
      .put(`members/${await memberId('downgraded@example.com')}/`)
      .body({ members: [{ tiers: [] }] })
      .expectStatus(200);

    const post = (await read(token).expectStatus(200)).body.posts[0];
    assert.equal(post.content_access, 'preview');
    assert.doesNotMatch(post.lexical, /GOLD_TAIL/);
  });

  it('refuses every token once the member signs out everywhere', async function () {
    const device = await signIn('signed-out@example.com');
    const token = await contentToken(device);
    const otherDevice = await signIn('signed-out@example.com');

    await otherDevice.delete('/api/session').body({ all: true }).expectStatus(204);

    const res = await read(token).expectStatus(401);
    assert.equal(res.body.errors[0].code, 'MEMBER_SESSION_REVOKED');
    assert.equal(res.body.posts, undefined);
    const tags = await contentAPIAgent
      .get('tags/')
      .header('Authorization', `GhostMembers ${token}`)
      .expectStatus(401);
    assert.equal(tags.body.errors[0].code, 'MEMBER_SESSION_REVOKED');
    await device.get('/api/session/content-token/').expectStatus(204);
  });

  it('refuses tokens that are not content tokens, never answering as a guest', async function () {
    const agent = await signIn('gold-reader@example.com');
    const identityToken = (await agent.get('/api/session/').expectStatus(200)).text;

    for (const token of [identityToken, 'not-a-jwt', '']) {
      const res = await read(token).expectStatus(401);
      assert.equal(res.body.errors[0].code, 'MEMBER_TOKEN_INVALID');
    }
  });

  it('reads a lowercase scheme as a member token, and refuses one without a Content API key', async function () {
    const token = await contentToken(await signIn('gold-reader@example.com'));

    const lowercase = await read()
      .header('Authorization', `ghostmembers ${token}`)
      .expectStatus(200);
    assert.equal(lowercase.body.posts[0].content_access, 'full');

    const { queryParams } = contentAPIAgent.defaults;
    contentAPIAgent.defaults.queryParams = {};
    try {
      const unkeyed = await read(token).expectStatus(403);
      assert.equal(unkeyed.body.posts, undefined);
      assert.match(unkeyed.headers['cache-control'], /private/);
      assert.match(unkeyed.headers['cache-control'], /no-store/);
    } finally {
      contentAPIAgent.defaults.queryParams = queryParams;
    }
  });

  it('behaves as before with the flag off', async function () {
    const agent = await signIn('gold-reader@example.com');
    const token = await contentToken(agent);
    mockManager.mockLabsDisabled('contentApiMemberReads');

    await agent.get('/api/session/content-token/').expectStatus(404);
    const refused = await read(token).expectStatus(401);
    assert.equal(refused.body.errors[0].code, 'invalid_token');

    const guest = await read().expectStatus(200);
    assert.equal(Object.hasOwn(guest.body.posts[0], 'lexical'), false);
    assert.equal(Object.hasOwn(guest.body.posts[0], 'content_access'), false);
    assert.doesNotMatch(guest.headers.vary, /Authorization/);
  });
});
