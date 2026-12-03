import assert from 'node:assert/strict';
import sinon from 'sinon';

const { agentProvider, fixtureManager, mockManager } = require('../../utils/e2e-framework');
const db = require('../../../core/server/data/db');
const BatchSendingService = require('../../../core/server/services/email-service/batch-sending-service');
const { waitForEmailStatus, waitForNoActiveSends } = require('../../utils/batch-email-utils');

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;

interface UsagePost {
  id: string;
  title: string;
  status: string;
  published_at: string | null;
}

interface Segment {
  id: string;
  slug: string;
  name: string;
  usage?: { posts: UsagePost[] };
}

interface Post {
  id: string;
  title: string;
  status: string;
  published_at: string | null;
  updated_at: string;
  email_segment: string;
  newsletter: { id: string } | null;
  email: { id: string } | null;
}

const inAnHour = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();

describe('The usage of a segment', function () {
  let agent: Agent;
  let newsletter: { id: string; slug: string };

  async function addSegment(name: string, filter = 'label:[vip]'): Promise<Segment> {
    const { body } = await agent
      .post('segments/')
      .body({ segments: [{ name, filter }] })
      .expectStatus(201);
    return body.segments[0];
  }

  async function addDraft(title = 'To segments'): Promise<Post> {
    const { body } = await agent
      .post('posts/')
      .body({ posts: [{ title, status: 'draft' }] })
      .expectStatus(201);
    return body.posts[0];
  }

  async function schedule(recipients: string, title?: string): Promise<Post> {
    const draft = await addDraft(title);
    const { body } = await agent
      .put(
        `posts/${draft.id}/?newsletter=${newsletter.slug}&email_segment=${encodeURIComponent(recipients)}`,
      )
      .body({
        posts: [{ status: 'scheduled', published_at: inAnHour(), updated_at: draft.updated_at }],
      })
      .expectStatus(200);
    return body.posts[0];
  }

  async function editPost(post: Post, changes: Partial<Post>): Promise<Post> {
    const { body } = await agent
      .put(`posts/${post.id}/`)
      .body({ posts: [{ ...changes, updated_at: post.updated_at }] })
      .expectStatus(200);
    return body.posts[0];
  }

  async function usageOf(id: string): Promise<UsagePost[]> {
    const { body } = await agent.get(`segments/${id}/?include=usage`).expectStatus(200);
    const [{ usage }]: Segment[] = body.segments;
    assert.ok(usage);
    return usage.posts;
  }

  const listed = (post: Post, status = post.status): UsagePost => ({
    id: post.id,
    title: post.title,
    status,
    published_at: post.published_at,
  });

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users', 'integrations');
    await agent.loginAsOwner();

    const { body } = await agent
      .post('newsletters/')
      .body({ newsletters: [{ name: 'Segmented sends' }] })
      .expectStatus(201);
    newsletter = body.newsletters[0];
  });

  beforeEach(function () {
    mockManager.mockLabsEnabled('memberSegments');
    mockManager.mockMailgun();
  });

  afterEach(async function () {
    try {
      await waitForNoActiveSends();
    } finally {
      sinon.restore();
      mockManager.restore();
      await db.knex('posts_segments').del();
      await db.knex('segments').del();
    }
  });

  describe('Usage', function () {
    it('lists the scheduled posts whose email names the segment, sent to or left out', async function () {
      const vip = await addSegment('VIP');
      const lapsed = await addSegment('Lapsed');
      const unused = await addSegment('Unused');

      const first = await schedule(`segment:${vip.slug}+segment:-${lapsed.slug}`, 'First');
      const second = await schedule(`segment:[${vip.slug},${unused.slug}]+status:paid`, 'Second');
      const third = await editPost(second, {
        published_at: new Date(Date.now() + 60e5).toISOString(),
      });

      const { body } = await agent.get('segments/?include=usage').expectStatus(200);
      const usage = Object.fromEntries(
        body.segments.map((segment: Segment) => [segment.name, segment.usage]),
      );
      assert.deepEqual(usage, {
        VIP: { posts: [listed(first), listed(third)] },
        Lapsed: { posts: [listed(first)] },
        Unused: { posts: [listed(third)] },
      });
      assert.deepEqual(await usageOf(vip.id), [listed(first), listed(third)]);
    });

    it('is only read when it is asked for', async function () {
      const vip = await addSegment('VIP');
      await schedule(`segment:${vip.slug}`);

      const { body: list } = await agent.get('segments/').expectStatus(200);
      const { body: read } = await agent.get(`segments/${vip.id}/`).expectStatus(200);
      const { body: both } = await agent
        .get(`segments/${vip.id}/?include=history,usage`)
        .expectStatus(200);

      assert.equal('usage' in list.segments[0], false);
      assert.equal('usage' in read.segments[0], false);
      assert.equal(both.segments[0].usage.posts.length, 1);
      assert.equal(both.segments[0].history.length, 1);
    });

    it('is empty for a segment no pending send names', async function () {
      const vip = await addSegment('VIP');
      await schedule('status:paid');

      assert.deepEqual(await usageOf(vip.id), []);
    });
    it("lists a published post until its email's audience is prepared", async function () {
      const vip = await addSegment('VIP');
      const scheduled = await schedule(`segment:${vip.slug}`);
      const sending = sinon.stub(BatchSendingService.prototype, 'scheduleEmail');
      const published = await editPost(scheduled, { status: 'published' });
      sending.restore();
      assert.ok(published.email);
      await db.knex('emails').where({ id: published.email.id }).update({ status: 'failed' });

      assert.deepEqual(await usageOf(vip.id), [listed(published)]);
      assert.equal(published.status, 'published');

      await agent.put(`emails/${published.email.id}/retry/`).expectStatus(200);
      await waitForEmailStatus(published.email.id);

      assert.deepEqual(await usageOf(vip.id), []);
    });

    it('stops listing a post that is returned to a draft', async function () {
      const vip = await addSegment('VIP');
      const scheduled = await schedule(`segment:${vip.slug}`);

      await editPost(scheduled, { status: 'draft' });

      assert.deepEqual(await usageOf(vip.id), []);
    });

    it('lists a post unscheduled in bulk, which keeps its recipients, as a draft', async function () {
      const vip = await addSegment('VIP');
      const scheduled = await schedule(`segment:${vip.slug}`);

      await agent
        .put(`posts/bulk/?filter=${encodeURIComponent(`id:'${scheduled.id}'`)}`)
        .body({ bulk: { action: 'unschedule' } })
        .expectStatus(200);

      const { body } = await agent.get(`posts/${scheduled.id}/`).expectStatus(200);
      const [draft]: Post[] = body.posts;
      assert.equal(draft.status, 'draft');
      assert.deepEqual(await usageOf(vip.id), [listed(draft)]);
    });
  });
});
