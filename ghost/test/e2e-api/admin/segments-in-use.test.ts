import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import ObjectID from 'bson-objectid';
import sinon from 'sinon';

const { agentProvider, fixtureManager, mockManager } = require('../../utils/e2e-framework');
const db = require('../../../core/server/data/db');
const BatchSendingService = require('../../../core/server/services/email-service/batch-sending-service');
const { waitForEmailStatus } = require('../../utils/batch-email-utils');

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;

interface Segment {
  id: string;
  slug: string;
  name: string;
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

describe('Segments in use by a pending send', function () {
  let agent: Agent;
  let newsletter: { id: string; slug: string };
  let directory: string;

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

  async function segmentExists(id: string): Promise<boolean> {
    const { body } = await agent.get('segments/').expectStatus(200);
    return body.segments.some((segment: Segment) => segment.id === id);
  }

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users', 'integrations');
    await agent.loginAsOwner();

    const { body } = await agent
      .post('newsletters/')
      .body({ newsletters: [{ name: 'Segmented sends' }] })
      .expectStatus(201);
    newsletter = body.newsletters[0];
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'segment-usage-e2e-'));
  });

  beforeEach(function () {
    mockManager.mockLabsEnabled('memberSegments');
    mockManager.mockMailgun();
  });

  afterEach(async function () {
    mockManager.restore();
    await db.knex('posts_segments').del();
    await db.knex('segments').del();
  });

  afterAll(async function () {
    await fs.remove(directory);
  });

  describe('Deleting a segment', function () {
    it('is refused while a scheduled post names the segment', async function () {
      const vip = await addSegment('VIP');
      await schedule(`segment:${vip.slug}`);

      const { body } = await agent.delete(`segments/${vip.id}/`).expectStatus(422);

      assert.equal(body.errors[0].code, 'SEGMENT_IN_USE');
      assert.equal(body.errors[0].property, 'id');
      assert.equal(await segmentExists(vip.id), true);
    });

    it('is refused while a scheduled post leaves the segment out', async function () {
      const vip = await addSegment('VIP');
      await schedule(`segment:-${vip.slug}`);

      const { body } = await agent.delete(`segments/${vip.id}/`).expectStatus(422);

      assert.equal(body.errors[0].code, 'SEGMENT_IN_USE');
    });

    it('works once the post is returned to a draft', async function () {
      const vip = await addSegment('VIP');
      const scheduled = await schedule(`segment:${vip.slug}`);

      const draft = await editPost(scheduled, { status: 'draft' });

      assert.equal(draft.email_segment, 'all');
      await agent.delete(`segments/${vip.id}/`).expectStatus(204);
      assert.equal(await segmentExists(vip.id), false);
    });

    it('works once the post is returned to a draft with the memberSegments flag off', async function () {
      const vip = await addSegment('VIP');
      const scheduled = await schedule(`segment:${vip.slug}`);
      mockManager.mockLabsDisabled('memberSegments');

      await editPost(scheduled, { status: 'draft' });

      await agent.delete(`segments/${vip.id}/`).expectStatus(204);
    });

    it("is refused after the post is published, until its email's audience is prepared", async function () {
      const vip = await addSegment('VIP');
      const draft = await addDraft();
      const sending = sinon.stub(BatchSendingService.prototype, 'scheduleEmail');
      const { body } = await agent
        .put(`posts/${draft.id}/?newsletter=${newsletter.slug}&email_segment=segment:${vip.slug}`)
        .body({ posts: [{ status: 'published', updated_at: draft.updated_at }] })
        .expectStatus(200);
      const [published]: Post[] = body.posts;
      assert.ok(published.email);
      sending.restore();

      const { body: refused } = await agent.delete(`segments/${vip.id}/`).expectStatus(422);
      assert.equal(refused.errors[0].code, 'SEGMENT_IN_USE');

      await db.knex('emails').where({ id: published.email.id }).update({ status: 'failed' });
      await agent.delete(`segments/${vip.id}/`).expectStatus(422);

      await agent.put(`emails/${published.email.id}/retry/`).expectStatus(200);
      const email = await waitForEmailStatus(published.email.id);
      assert.equal(email.get('status'), 'submitted', email.get('error'));
      assert.ok(email.get('prepared_at'));
      await agent.delete(`segments/${vip.id}/`).expectStatus(204);
    });

    it("works once a scheduled post is published and its email's audience is prepared", async function () {
      const vip = await addSegment('VIP');
      const scheduled = await schedule(`segment:${vip.slug}`);

      const published = await editPost(scheduled, { status: 'published' });

      assert.ok(published.email);
      const email = await waitForEmailStatus(published.email.id);
      assert.equal(email.get('status'), 'submitted', email.get('error'));
      await agent.delete(`segments/${vip.id}/`).expectStatus(204);
    });

    it('works once the scheduled post is deleted', async function () {
      const vip = await addSegment('VIP');
      const lapsed = await addSegment('Lapsed');
      const one = await schedule(`segment:${vip.slug}`, 'One');
      const two = await schedule(`segment:${lapsed.slug}`, 'Two');

      await agent.delete(`posts/${one.id}/`).expectStatus(204);
      await agent.delete(`posts/?filter=${encodeURIComponent(`id:'${two.id}'`)}`).expectStatus(200);

      await agent.delete(`segments/${vip.id}/`).expectStatus(204);
      await agent.delete(`segments/${lapsed.id}/`).expectStatus(204);
    });

    it('works once all content is deleted', async function () {
      const vip = await addSegment('VIP');
      await schedule(`segment:${vip.slug}`);

      await agent.delete('db/').expectStatus(204);

      await agent.delete(`segments/${vip.id}/`).expectStatus(204);
    });
  });

  describe('Other writes to a post', function () {
    it('rejects scheduling an email to a segment that does not exist', async function () {
      const draft = await addDraft();

      const { body } = await agent
        .put(`posts/${draft.id}/?newsletter=${newsletter.slug}&email_segment=segment:no-such`)
        .body({
          posts: [{ status: 'scheduled', published_at: inAnHour(), updated_at: draft.updated_at }],
        })
        .expectStatus(422);

      assert.equal(body.errors[0].message, 'Validation error, cannot edit post.');
      assert.match(body.errors[0].context, /Segment not found/);
      const { body: read } = await agent.get(`posts/${draft.id}/`).expectStatus(200);
      assert.equal(read.posts[0].status, 'draft');
    });

    it('releases the segment when posts are unscheduled in bulk, as when one is unscheduled alone', async function () {
      const vip = await addSegment('VIP');
      const alone = await schedule(`segment:${vip.slug}`, 'Alone');
      const first = await schedule(`segment:${vip.slug}`, 'First');
      const second = await schedule(`segment:-${vip.slug}`, 'Second');

      await editPost(alone, { status: 'draft' });
      await agent
        .put(`posts/bulk/?filter=${encodeURIComponent(`id:['${first.id}','${second.id}']`)}`)
        .body({ bulk: { action: 'unschedule' } })
        .expectStatus(200);

      const { body } = await agent
        .get(
          `posts/?filter=${encodeURIComponent(`id:['${alone.id}','${first.id}','${second.id}']`)}`,
        )
        .expectStatus(200);
      const states = body.posts.map(({ status, email_segment, newsletter: sentThrough }: Post) => ({
        status,
        email_segment,
        newsletter: sentThrough,
      }));
      assert.deepEqual(states, [
        { status: 'draft', email_segment: 'all', newsletter: null },
        { status: 'draft', email_segment: 'all', newsletter: null },
        { status: 'draft', email_segment: 'all', newsletter: null },
      ]);
      const { body: read } = await agent.get(`segments/${vip.id}/?include=usage`).expectStatus(200);
      assert.deepEqual(read.segments[0].usage.posts, []);
      await agent.delete(`segments/${vip.id}/`).expectStatus(204);
    });

    it('does not put a copy of a scheduled post in use', async function () {
      const vip = await addSegment('VIP');
      const scheduled = await schedule(`segment:${vip.slug}`);

      const { body } = await agent.post(`posts/${scheduled.id}/copy/`).expectStatus(201);

      assert.equal(body.posts[0].status, 'draft');
      assert.equal(body.posts[0].newsletter, null);
      await editPost(scheduled, { status: 'draft' });
      await agent.delete(`segments/${vip.id}/`).expectStatus(204);
    });

    it('imports posts that name segments as they are, and binds the scheduled ones', async function () {
      const vip = await addSegment('VIP');
      const file = path.join(directory, 'export.json');
      const post = (slug: string, status: string, recipients: string) => ({
        id: new ObjectID().toHexString(),
        title: slug,
        slug,
        status,
        published_at:
          status === 'published' ? new Date(Date.now() - 60 * 60 * 1000).toISOString() : inAnHour(),
        newsletter_id: newsletter.id,
        email_recipient_filter: recipients,
      });
      const posts = [
        post('imported-published', 'published', `segment:${vip.slug}`),
        post('imported-scheduled', 'scheduled', `segment:-${vip.slug}`),
        post('imported-unknown', 'scheduled', 'segment:not-on-this-site'),
      ];
      await fs.writeFile(
        file,
        JSON.stringify({ db: [{ meta: { version: '6.0.0' }, data: { posts } }] }),
      );

      const { body: report } = await agent.post('db/').attach('importfile', file).expectStatus(200);

      const { body } = await agent
        .get(
          `posts/?filter=${encodeURIComponent('slug:[imported-published,imported-scheduled,imported-unknown]')}&order=${encodeURIComponent('slug asc')}`,
        )
        .expectStatus(200);
      const imported: Post[] = body.posts;
      assert.deepEqual(
        imported.map(({ status, email_segment, newsletter: sentThrough }) => ({
          status,
          email_segment,
          newsletter: sentThrough?.id ?? null,
        })),
        [
          { status: 'published', email_segment: 'segment:vip', newsletter: newsletter.id },
          { status: 'scheduled', email_segment: 'segment:-vip', newsletter: newsletter.id },
          { status: 'draft', email_segment: 'all', newsletter: null },
        ],
      );
      assert.deepEqual(await db.knex('posts_segments').select('post_id', 'segment_slug'), [
        { post_id: imported[1].id, segment_slug: 'vip' },
      ]);
      const warnings: string[] = report.problems.map(
        (problem: { message: string }) => problem.message,
      );
      assert.deepEqual(
        warnings.filter((message) => message.includes('segment')),
        [
          'Post "imported-unknown" was imported as a draft without its email recipients, because they name a segment this site does not have: not-on-this-site.',
        ],
      );
      await agent.delete(`segments/${vip.id}/`).expectStatus(422);
    });
  });
});
