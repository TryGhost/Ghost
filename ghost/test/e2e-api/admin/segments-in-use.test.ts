import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import ObjectID from 'bson-objectid';

const { agentProvider, fixtureManager, mockManager } = require('../../utils/e2e-framework');
const db = require('../../../core/server/data/db');
const segmentsService: typeof import('../../../core/server/services/segments') = require('../../../core/server/services/segments');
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

    it('works once the post is published, and the email keeps its copy', async function () {
      const vip = await addSegment('VIP');
      const scheduled = await schedule(`segment:${vip.slug}`);

      const published = await editPost(scheduled, { status: 'published' });

      assert.ok(published.email);
      await agent.delete(`segments/${vip.id}/`).expectStatus(204);
      assert.deepEqual(
        await db
          .knex('emails_segments')
          .where({ email_id: published.email.id })
          .select('segment_id', 'slug', 'name', 'filter'),
        [{ segment_id: null, slug: 'vip', name: 'VIP', filter: 'label:[vip]' }],
      );
      const email = await waitForEmailStatus(published.email.id);
      assert.equal(email.get('status'), 'submitted', email.get('error'));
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

    it('is refused by the database for a post scheduled after the delete first read', async function () {
      const vip = await addSegment('VIP');
      const { knex } = db;

      const refused = await knex.transaction(async (trx: typeof knex) => {
        await trx('posts_segments').select('id');
        await schedule(`segment:${vip.slug}`);
        return segmentsService.default.service.destroy({ actor: null }, vip.id, trx).then(
          () => undefined,
          (err: unknown) => err,
        );
      });

      assert.ok(refused instanceof Error && 'code' in refused);
      assert.equal(refused.code, 'SEGMENT_IN_USE');
      assert.equal(await segmentExists(vip.id), true);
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

      assert.match(body.errors[0].context, /No segment has the slug no-such/);
      const { body: read } = await agent.get(`posts/${draft.id}/`).expectStatus(200);
      assert.equal(read.posts[0].status, 'draft');
    });

    it('keeps the segment in use when posts are unscheduled in bulk, which keeps their recipients', async function () {
      const vip = await addSegment('VIP');
      const scheduled = await schedule(`segment:${vip.slug}`);

      await agent
        .put(`posts/bulk/?filter=${encodeURIComponent(`id:'${scheduled.id}'`)}`)
        .body({ bulk: { action: 'unschedule' } })
        .expectStatus(200);

      const { body } = await agent.get(`posts/${scheduled.id}/`).expectStatus(200);
      const [draft]: Post[] = body.posts;
      assert.equal(draft.status, 'draft');
      assert.equal(draft.email_segment, `segment:${vip.slug}`);
      await agent.delete(`segments/${vip.id}/`).expectStatus(422);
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

    it('imports a scheduled post without its send to a segment', async function () {
      const vip = await addSegment('VIP');
      const file = path.join(directory, 'export.json');
      const posts = [
        {
          id: new ObjectID().toHexString(),
          title: 'Imported to a segment',
          slug: 'imported-to-a-segment',
          status: 'scheduled',
          published_at: inAnHour(),
          newsletter_id: newsletter.id,
          email_recipient_filter: `segment:${vip.slug}`,
        },
        {
          id: new ObjectID().toHexString(),
          title: 'Imported to paid members',
          slug: 'imported-to-paid-members',
          status: 'scheduled',
          published_at: inAnHour(),
          newsletter_id: newsletter.id,
          email_recipient_filter: 'status:-free',
        },
      ];
      await fs.writeFile(
        file,
        JSON.stringify({ db: [{ meta: { version: '6.0.0' }, data: { posts } }] }),
      );

      await agent.post('db/').attach('importfile', file).expectStatus(200);

      const { body } = await agent
        .get(
          `posts/?filter=${encodeURIComponent('slug:[imported-to-a-segment,imported-to-paid-members]')}&order=${encodeURIComponent('slug asc')}`,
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
          { status: 'scheduled', email_segment: 'all', newsletter: null },
          { status: 'scheduled', email_segment: 'status:-free', newsletter: newsletter.id },
        ],
      );
      await agent.delete(`segments/${vip.id}/`).expectStatus(204);
    });
  });
});
