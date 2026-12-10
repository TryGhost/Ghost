import assert from 'node:assert/strict';
import ObjectId from 'bson-objectid';
import { appTokens, removeAppTokens } from '../../utils/app-reads';
import { agentProvider, fixtureManager, mockManager } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');

// Apps get tokens from Better Auth's OAuth provider, so they work only under its engine
const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & { [key: string]: any };

const knex = () => models.Base.knex;
const id = () => new ObjectId().toHexString();

const READS_STATS = ['post:read', 'post:read_stats'];

// An email's fields by the scope that returns them
const EMAIL_STATUS = ['id', 'post_id', 'status'];
const EMAIL_COUNTS = [
  'email_count',
  'csd_email_count',
  'delivered_count',
  'opened_count',
  'failed_count',
  'track_opens',
  'track_clicks',
  'feedback_enabled',
  'submitted_at',
  'created_at',
  'updated_at',
];

interface SentPost {
  id: string;
  uuid: string;
  links: { id: string; from: string; to: string }[];
  /** The members who signed up on the post */
  signups: { free_members: number; paid_members: number };
}

/**
 * Sends `post` as an email to three members with two links in it. Two members clicked the first
 * link, one of them twice, and one of those two clicked the second and gave positive feedback.
 */
async function sendWithClicks(post: Omit<SentPost, 'links'>, members: { id: string }[]) {
  const sent = new Date('2026-01-01T10:00:00Z');
  const clicked = new Date('2026-01-01T11:00:00Z');
  await knex()('emails').insert({
    id: id(),
    post_id: post.id,
    uuid: '6b6afda6-4b5e-4893-bff6-f16859e8349a',
    status: 'submitted',
    recipient_filter: 'status:-free',
    error: 'The provider refused a batch',
    error_data: '{"recipients":["member@example.com"]}',
    email_count: 3,
    delivered_count: 3,
    opened_count: 2,
    failed_count: 0,
    subject: 'A subject',
    source_type: 'lexical',
    track_opens: true,
    track_clicks: true,
    feedback_enabled: false,
    submitted_at: sent,
    created_at: sent,
    updated_at: sent,
  });
  const links = ['first', 'second'].map((name) => ({
    id: id(),
    from: `/r/${post.id.slice(-6)}${name}`,
    to: `https://example.com/${name}`,
  }));
  await knex()('redirects').insert(
    links.map((link) => ({ ...link, post_id: post.id, created_at: sent, updated_at: sent })),
  );
  const [first, second] = links;
  const [one, two] = members;
  await knex()('members_click_events').insert(
    [
      [one, first],
      [one, first],
      [two, first],
      [one, second],
    ].map(([member, link]) => ({
      id: id(),
      member_id: member!.id,
      redirect_id: link!.id,
      created_at: clicked,
    })),
  );
  // The first member liked the post
  await knex()('members_feedback').insert({
    id: id(),
    member_id: one!.id,
    post_id: post.id,
    score: 1,
    created_at: clicked,
    updated_at: clicked,
  });
  return { ...post, links };
}

describe.skipIf(!isBetterAuth)('How a post performed, for an app', function () {
  let agent: Agent;
  let tokenFor: ReturnType<typeof appTokens>;
  let published: SentPost;
  let emailOnly: SentPost;
  let members: { id: string; uuid: string; email: string; name: string }[];

  const get = async (path: string, scopes: string[]) =>
    agent.get(path).header('Authorization', await tokenFor(scopes));

  /** The body of a request Ghost allows the app */
  const read = async (path: string, scopes: string[]) => {
    const response = await get(path, scopes);
    assert.equal(response.statusCode, 200, `${path}: ${JSON.stringify(response.body)}`);
    return response.body;
  };

  const refusal = ({ body }: { body: any }) => [body.errors?.[0]?.code, body.errors?.[0]?.message];
  const lacks = (scope: string) => [
    'APP_SCOPE_REQUIRED',
    `This app was not approved for the ${scope} scope`,
  ];

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users', 'posts', 'members');
    tokenFor = appTokens(knex, () => fixtureManager.get('users', 0).id);
    members = [0, 1, 2].map((index) => fixtureManager.get('members', index));

    // The fixtures have two free signups and a paid one on the first post
    const post = fixtureManager.get('posts', 0);
    published = await sendWithClicks(
      { id: post.id, uuid: post.uuid, signups: { free_members: 2, paid_members: 1 } },
      members,
    );

    // A post sent only as an email has the status `sent`, which only sending sets
    const draft = (
      await models.Post.add(
        { title: 'Sent only as an email', email_only: true },
        { context: { internal: true } },
      )
    ).toJSON();
    await knex()('posts')
      .where({ id: draft.id })
      .update({ status: 'sent', published_at: new Date('2026-01-01T10:00:00Z') });
    await knex()('members_created_events').insert({
      id: id(),
      member_id: members[2]!.id,
      attribution_id: draft.id,
      attribution_type: 'post',
      attribution_url: '/sent-only-as-an-email/',
      source: 'member',
      created_at: new Date('2026-01-02T10:00:00Z'),
    });
    emailOnly = await sendWithClicks(
      { id: draft.id, uuid: draft.uuid, signups: { free_members: 1, paid_members: 0 } },
      members,
    );
  });

  beforeEach(function () {
    agent.clearCookies();
  });

  afterEach(function () {
    mockManager.restore();
  });

  afterAll(async function () {
    await removeAppTokens(knex());
  });

  for (const [name, postOf] of [
    ['a published post', () => published],
    ['a post sent only as an email', () => emailOnly],
  ] as const) {
    describe(`of ${name}`, function () {
      it('returns the post’s links, each with the number of members who clicked it', async function () {
        const post = postOf();
        const body = await read(`stats/posts/${post.id}/links/`, READS_STATS);

        const [first, second] = post.links;
        const link = ({ id: linkId, from, to }: SentPost['links'][number], clicks: number) => ({
          post_id: post.id,
          link: {
            link_id: linkId,
            from: new URL(from, configUtils.config.get('url')).href,
            to,
            edited: false,
          },
          count: { clicks },
        });
        assert.deepEqual(body, { links: [link(first!, 2), link(second!, 1)] });
      });

      it('returns the same links to an app as to the Owner', async function () {
        const post = postOf();
        const app = await get(`stats/posts/${post.id}/links/`, READS_STATS);
        await agent.loginAsOwner();
        const owner = await agent.get(`stats/posts/${post.id}/links/`).expectStatus(200);

        assert.deepEqual(app.body, owner.body);
      });

      it('returns the post’s numbers from the stats route', async function () {
        const post = postOf();
        const body = await read(`stats/posts/${post.id}/stats/`, READS_STATS);

        assert.deepEqual(body, {
          stats: [
            {
              id: post.id,
              recipient_count: 3,
              opened_count: 2,
              open_rate: (2 / 3) * 100,
              member_delta: post.signups.free_members + post.signups.paid_members,
              ...post.signups,
              visitors: 0,
            },
          ],
        });
      });

      it('returns the email’s counts and the members who clicked, counted once each, only with post:read_stats', async function () {
        const post = postOf();
        const [withStats] = (await read(`posts/${post.id}/`, READS_STATS)).posts;

        const { email } = withStats;
        // Ghost's default includes count the clicks. It fills in the feedback totals as 0
        // unless the request includes them.
        assert.deepEqual(withStats.count, {
          clicks: 2,
          positive_feedback: 0,
          negative_feedback: 0,
        });
        const include = 'count.clicks,count.positive_feedback,count.negative_feedback';
        const [included] = (await read(`posts/${post.id}/?include=${include}`, READS_STATS)).posts;
        assert.deepEqual(included.count, {
          clicks: 2,
          positive_feedback: 1,
          negative_feedback: 0,
        });
        assert.deepEqual(Object.keys(email).sort(), [...EMAIL_STATUS, ...EMAIL_COUNTS].sort());
        assert.deepEqual([email.email_count, email.delivered_count, email.opened_count], [3, 3, 2]);

        const [without] = (await read(`posts/${post.id}/`, ['post:read'])).posts;
        assert.equal(without.count, undefined);
        assert.deepEqual(Object.keys(without.email).sort(), [...EMAIL_STATUS].sort());
      });

      it('refuses the links and the stats to an app without post:read_stats or without post:read', async function () {
        const post = postOf();
        for (const path of [`stats/posts/${post.id}/links/`, `stats/posts/${post.id}/stats/`]) {
          for (const [scopes, lacking] of [
            [['post:read'], 'post:read_stats'],
            [['post:browse'], 'post:read_stats'],
            [['post:read_stats'], 'post:read'],
            [['post:browse', 'post:read_stats'], 'post:read'],
          ] as const) {
            const response = await get(path, [...scopes]);
            assert.equal(response.statusCode, 403, `${path} with ${scopes}`);
            assert.deepEqual(refusal(response), lacks(lacking), `${path} with ${scopes}`);
          }
        }
      });
    });
  }

  it('returns only the links of the post asked for', async function () {
    const body = await read(`stats/posts/${published.id}/links/`, READS_STATS);

    assert.deepEqual(
      body.links.map((each: { post_id: string }) => each.post_id),
      [published.id, published.id],
    );
    // The other post's links are in the same table
    assert.equal((await knex()('redirects').pluck('id')).length, 4);
  });

  it('returns the links of the post in the URL, whatever id the query or a body names', async function () {
    const header = await tokenFor(READS_STATS);
    const path = `stats/posts/${published.id}/links/`;

    for (const request of [
      agent.get(`${path}?id=${emailOnly.id}`),
      agent.get(path).body({ id: emailOnly.id }),
      agent.get(path).body({ id: [published.id, emailOnly.id] }),
    ]) {
      const { body } = await request.header('Authorization', header).expectStatus(200);
      assert.deepEqual(
        body.links.map((each: { post_id: string }) => each.post_id),
        [published.id, published.id],
      );
    }
  });

  it('returns no link for a post that was never sent, and 404 for a post that doesn’t exist', async function () {
    const unsent = fixtureManager.get('posts', 1).id;
    const body = await read(`stats/posts/${unsent}/links/`, READS_STATS);
    assert.deepEqual(body, { links: [] });

    assert.equal((await get(`stats/posts/${id()}/links/`, READS_STATS)).statusCode, 404);
  });

  it('refuses every app the links of the whole site and a change to a link', async function () {
    const scopes = ['post:browse', ...READS_STATS, 'post:edit'];
    const header = await tokenFor(scopes);
    const filter = encodeURIComponent(`post_id:'${published.id}'`);

    for (const response of [
      await agent.get('links/').header('Authorization', header),
      await agent.get(`links/?filter=${filter}`).header('Authorization', header),
      await agent
        .put(`links/bulk/?filter=${filter}`)
        .header('Authorization', header)
        .body({ bulk: { action: 'updateLink', meta: { link: { to: 'https://example.com/' } } } }),
    ]) {
      assert.equal(response.statusCode, 403);
      assert.equal(refusal(response)[0], 'APP_NOT_ALLOWED');
    }
    assert.deepEqual(
      await knex()('redirects').where({ post_id: published.id }).orderBy('to').pluck('to'),
      published.links.map((link) => link.to),
    );
  });

  it('names no member in anything post:read_stats returns', async function () {
    const header = await tokenFor(READS_STATS);
    const returned = [];
    for (const post of [published, emailOnly]) {
      const include = 'email,count.clicks,count.signups,count.positive_feedback,sentiment';
      for (const path of [
        `stats/posts/${post.id}/links/`,
        `stats/posts/${post.id}/stats/`,
        `posts/${post.id}/?include=${include}`,
      ]) {
        returned.push(await agent.get(path).header('Authorization', header).expectStatus(200));
      }
      returned.push(
        await agent
          .post('stats/posts-member-counts/')
          .header('Authorization', header)
          .body({ postIds: [post.id] })
          .expectStatus(200),
        await agent
          .post('stats/posts-visitor-counts/')
          .header('Authorization', header)
          .body({ postUuids: [post.uuid] })
          .expectStatus(200),
      );
    }

    const text = JSON.stringify(returned.map(({ body }) => body));
    for (const member of members) {
      for (const identifier of [member.id, member.uuid, member.email, member.name]) {
        assert.ok(!text.includes(identifier), `A response holds a member’s ${identifier}`);
      }
    }
    // The email's recipients and its provider's errors
    for (const hidden of ['status:-free', 'The provider refused a batch', 'member@example.com']) {
      assert.ok(!text.includes(hidden), `A response holds ${hidden}`);
    }
  });

  it('answers no app once the apps flag is off', async function () {
    const header = await tokenFor(READS_STATS);
    mockManager.mockLabsDisabled('apps');

    for (const path of [
      `stats/posts/${published.id}/links/`,
      `stats/posts/${emailOnly.id}/stats/`,
    ]) {
      const response = await agent.get(path).header('Authorization', header);
      assert.equal(response.statusCode, 401, path);
      assert.equal(refusal(response)[0], 'APP_TOKEN_INVALID', path);
    }
  });
});

// Staff reach the new route by the permission they hold for the post, and the site's links as
// before
describe('One post’s links, for staff', function () {
  let agent: Agent;
  let postId: string;

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users', 'posts', 'links');
    postId = fixtureManager.get('posts', 0).id;
  });

  it('returns the Owner the links the site-wide list returns for the post', async function () {
    await agent.loginAsOwner();
    const filter = encodeURIComponent(`post_id:'${postId}'`);
    const listed = await agent.get(`links/?filter=${filter}`).expectStatus(200);
    const { body } = await agent.get(`stats/posts/${postId}/links/`).expectStatus(200);

    assert.equal(body.links.length, 3);
    assert.deepEqual(body.links, listed.body.links);
  });

  it('leaves the site-wide list and link edits to Administrators', async function () {
    await agent.loginAsEditor();

    await agent.get('links/').expectStatus(403);
    await agent.put("links/bulk/?filter=post_id:'x'").body({ bulk: {} }).expectStatus(403);
    await agent.get(`stats/posts/${postId}/links/`).expectStatus(200);
  });
});
