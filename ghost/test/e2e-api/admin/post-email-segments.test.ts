import assert from 'node:assert/strict';
import type { SpanDocument } from '../../../core/server/lib/tracing/create-tracer';

const { agentProvider, fixtureManager, mockManager } = require('../../utils/e2e-framework');
const db = require('../../../core/server/data/db');
const { waitForEmailStatus } = require('../../utils/batch-email-utils');

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;

const MEMBERS = {
  ada: { labels: ['vip'], subscribed: true, emailDisabled: false },
  grace: { labels: ['vip', 'founder'], subscribed: true, emailDisabled: false },
  alan: { labels: ['founder'], subscribed: true, emailDisabled: false },
  linus: { labels: [], subscribed: true, emailDisabled: false },
  katherine: { labels: ['vip'], subscribed: false, emailDisabled: false },
  hedy: { labels: ['vip'], subscribed: true, emailDisabled: true },
} as const;

const emailOf = (name: string) => `${name}@email-segments.example`;
const nameOf = (email: string) => email.replace('@email-segments.example', '');

interface Segment {
  id: string;
  slug: string;
  name: string;
  filter: string;
}

describe('Emailing a post to segments', function () {
  let agent: Agent;
  let newsletter: { id: string; slug: string };

  async function addSegment(name: string, filter: string): Promise<Segment> {
    const { body } = await agent
      .post('segments/')
      .body({ segments: [{ name, filter }] })
      .expectStatus(201);
    return body.segments[0];
  }

  async function addDraft() {
    const { body } = await agent
      .post('posts/')
      .body({ posts: [{ title: 'To segments', status: 'draft' }] })
      .expectStatus(201);
    return body.posts[0];
  }

  async function publishTo(recipients: string) {
    const draft = await addDraft();
    const { body } = await agent
      .put(
        `posts/${draft.id}/?newsletter=${newsletter.slug}&email_segment=${encodeURIComponent(recipients)}`,
      )
      .body({ posts: [{ status: 'published', updated_at: draft.updated_at }] })
      .expectStatus(200);
    return body.posts[0];
  }

  async function recipientsOf(emailId: string): Promise<string[]> {
    const email = await waitForEmailStatus(emailId);
    assert.equal(email.get('status'), 'submitted', email.get('error'));
    const addresses: string[] = await db
      .knex('email_recipients')
      .where({ email_id: emailId })
      .pluck('member_email');
    return addresses.map(nameOf).sort();
  }

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users', 'integrations');
    await agent.loginAsOwner();

    const { body: newsletters } = await agent
      .post('newsletters/')
      .body({ newsletters: [{ name: 'Segmented sends' }] })
      .expectStatus(201);
    newsletter = newsletters.newsletters[0];

    for (const [name, member] of Object.entries(MEMBERS)) {
      await agent
        .post('members/')
        .body({
          members: [
            {
              email: emailOf(name),
              name,
              labels: [...member.labels],
              newsletters: member.subscribed ? [{ id: newsletter.id }] : [],
            },
          ],
        })
        .expectStatus(201);
      if (member.emailDisabled) {
        await db
          .knex('members')
          .where({ email: emailOf(name) })
          .update({ email_disabled: true });
      }
    }
  });

  beforeEach(function () {
    mockManager.mockLabsEnabled('memberSegments');
    mockManager.mockMailgun();
  });

  afterEach(async function () {
    mockManager.restore();
    await db.knex('segments').del();
  });

  describe('Publishing', function () {
    it("sends to a segment's members who subscribe to the newsletter and can be emailed", async function () {
      const vip = await addSegment('VIP', 'label:[vip]');

      const post = await publishTo(`segment:${vip.slug}`);

      assert.equal(post.email_segment, `segment:${vip.slug}`);
      assert.equal(post.email.recipient_filter, `segment:${vip.slug}`);
      assert.deepEqual(await recipientsOf(post.email.id), ['ada', 'grace']);
    });

    it('leaves out the members of a segment', async function () {
      const vip = await addSegment('VIP', 'label:[vip]');

      const post = await publishTo(`segment:-${vip.slug}`);

      assert.deepEqual(await recipientsOf(post.email.id), ['alan', 'linus']);
    });

    it('sends to the members of any of several segments', async function () {
      const vip = await addSegment('VIP', 'label:[vip]');
      const founders = await addSegment('Founders', 'label:[founder]');

      const post = await publishTo(`segment:[${vip.slug},${founders.slug}]`);

      assert.deepEqual(await recipientsOf(post.email.id), ['ada', 'alan', 'grace']);
    });

    it('combines segments with each other and with other conditions', async function () {
      const vip = await addSegment('VIP', 'label:[vip]');
      const founders = await addSegment('Founders', 'label:[founder]');

      const leftOut = await publishTo(`segment:${founders.slug}+segment:-${vip.slug}`);
      const narrowed = await publishTo(`segment:${vip.slug}+label:founder`);

      assert.deepEqual(await recipientsOf(leftOut.email.id), ['alan']);
      assert.deepEqual(await recipientsOf(narrowed.email.id), ['grace']);
    });

    it('sends to a segment nobody is in', async function () {
      const nobody = await addSegment('Nobody', 'label:[no-member-has-this]');

      const post = await publishTo(`segment:${nobody.slug}`);

      assert.equal(post.status, 'published');
      assert.deepEqual(await recipientsOf(post.email.id), []);
    });

    it('rejects recipients that name a segment that does not exist', async function () {
      const draft = await addDraft();

      const { body } = await agent
        .put(`posts/${draft.id}/?newsletter=${newsletter.slug}&email_segment=segment:no-such`)
        .body({ posts: [{ status: 'published', updated_at: draft.updated_at }] })
        .expectStatus(400);

      assert.match(body.errors[0].context, /valid filter/);
      const { body: read } = await agent.get(`posts/${draft.id}/`).expectStatus(200);
      assert.equal(read.posts[0].status, 'draft');
      assert.equal(read.posts[0].email, null);
    });
  });

  describe('Audience preparation', function () {
    let metrics: { tracked(name: string): SpanDocument[] };

    beforeEach(function () {
      metrics = mockManager.mockMetrics();
    });

    it('records how many segments the recipients of each prepared email name', async function () {
      const vip = await addSegment('VIP', 'label:[vip]');
      const founders = await addSegment('Founders', 'label:[founder]');

      const toSegments = await publishTo(`segment:[${vip.slug},${founders.slug}]`);
      await recipientsOf(toSegments.email.id);
      const toFree = await publishTo('status:free');
      await recipientsOf(toFree.email.id);

      expect(metrics.tracked('email.prepare_audience')).toMatchObject([
        { event: { outcome: 'success' }, numeric_labels: { segments: 2 } },
        { event: { outcome: 'success' }, numeric_labels: { segments: 0 } },
      ]);
    });
  });

  describe('Scheduling', function () {
    it('sends to the segment as it is when the post is sent', async function () {
      const vip = await addSegment('VIP', 'label:[vip]');
      const draft = await addDraft();
      const { body: scheduled } = await agent
        .put(
          `posts/${draft.id}/?newsletter=${newsletter.slug}&email_segment=${encodeURIComponent(`segment:${vip.slug}`)}`,
        )
        .body({
          posts: [
            {
              status: 'scheduled',
              published_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
              updated_at: draft.updated_at,
            },
          ],
        })
        .expectStatus(200);
      await agent
        .put(`segments/${vip.id}/`)
        .body({ segments: [{ name: 'Founders', filter: 'label:[founder]' }] })
        .expectStatus(200);

      const { body: published } = await agent
        .put(`posts/${draft.id}/`)
        .body({ posts: [{ status: 'published', updated_at: scheduled.posts[0].updated_at }] })
        .expectStatus(200);

      assert.equal(published.posts[0].email.recipient_filter, `segment:${vip.slug}`);
      assert.deepEqual(await recipientsOf(published.posts[0].email.id), ['alan', 'grace']);
    });
  });

  describe('With the memberSegments flag off', function () {
    let vip: Segment;

    beforeEach(async function () {
      vip = await addSegment('VIP', 'label:[vip]');
      mockManager.mockLabsDisabled('memberSegments');
    });

    it('rejects scheduling an email to a filter that names a segment', async function () {
      const draft = await addDraft();

      const { body } = await agent
        .put(
          `posts/${draft.id}/?newsletter=${newsletter.slug}&email_segment=${encodeURIComponent(`segment:${vip.slug}`)}`,
        )
        .body({
          posts: [
            {
              status: 'scheduled',
              published_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
              updated_at: draft.updated_at,
            },
          ],
        })
        .expectStatus(400);

      assert.match(body.errors[0].context, /Emails cannot be sent to a segment yet/);
    });

    it('rejects publishing an email to a filter that names a segment', async function () {
      const draft = await addDraft();

      const { body: rejected } = await agent
        .put(
          `posts/${draft.id}/?newsletter=${newsletter.slug}&email_segment=${encodeURIComponent(`segment:${vip.slug}`)}`,
        )
        .body({ posts: [{ status: 'published', updated_at: draft.updated_at }] })
        .expectStatus(400);

      assert.match(rejected.errors[0].context, /Emails cannot be sent to a segment yet/);
      const { body } = await agent.get(`posts/${draft.id}/`).expectStatus(200);
      assert.equal(body.posts[0].status, 'draft');
      assert.deepEqual(await db.knex('emails').where({ post_id: draft.id }), []);
    });
  });
});
