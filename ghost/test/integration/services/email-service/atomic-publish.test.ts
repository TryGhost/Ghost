import assert from 'node:assert/strict';
import { vi } from 'vitest';
import type { Knex } from 'knex';
import type { GhostServer } from '../../../../core/server/ghost-server';
import sinon, { type SinonStub } from 'sinon';
import { transactionsWaitingOn } from '../../../utils/lock-waits';
const DomainEvents = require('@tryghost/domain-events');
const { parseCondition } = require('../../../../core/server/lib/filters');
const { PostsBulkUnpublishedEvent } = require('../../../../core/shared/events-ts');
const { agentProvider, fixtureManager, mockManager } = require('../../../utils/e2e-framework');
const models = require('../../../../core/server/models');
const db = require('../../../../core/server/data/db');
const events = require('../../../../core/server/lib/common/events');
const jobsService = require('../../../../core/server/services/jobs-service');
const SendEmailJob =
  require('../../../../core/server/services/email-service/jobs/send-email-job').default;
const EmailService = require('../../../../core/server/services/email-service/email-service');
const getPostsService = require('../../../../core/server/services/posts/posts-service-instance');
const scheduling = require('../../../../core/server/services/posts/post-scheduling');
const { getSignedAdminToken } = require('../../../../core/server/adapters/scheduling/utils');

describe('Atomic newsletter publication', function () {
  let agent: Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;
  let ghostServer: GhostServer;
  let post: { id: string; get(key: 'updated_at'): Date };
  let newsletter: { id: string; slug: string };

  let dispatch: SinonStub;

  beforeAll(async function () {
    const agents = await agentProvider.getAgentsWithFrontend();
    agent = agents.adminAgent;
    ghostServer = agents.ghostServer;
    await fixtureManager.init('newsletters', 'members:newsletters');
    await agent.loginAsOwner();
    newsletter = fixtureManager.get('newsletters', 0);
  });

  beforeEach(async function () {
    mockManager.mockMail();
    mockManager.mockStripe();
    dispatch = sinon.stub(jobsService.getInstance(), 'dispatch').resolves();
    post = await models.Post.add(
      {
        title: 'Atomic newsletter publication',
        status: 'draft',
      },
      { context: { internal: true } },
    );
  });

  afterEach(function () {
    sinon.restore();
    mockManager.restore();
  });

  afterAll(async function () {
    await ghostServer.stop();
  });

  const frame = (
    transacting?: Knex.Transaction,
    options: { newsletter?: string; email_segment?: string } = {},
  ) => ({
    data: { posts: [{ status: 'published' }] },
    options: {
      id: post.id,
      context: { internal: true },
      transacting,
      newsletter: newsletter.slug as string | undefined,
      withRelated: ['email'],
      ...options,
    },
  });

  const readPost = () => models.Post.findOne({ id: post.id, status: 'all' });
  const readEmail = (transacting?: Knex.Transaction) =>
    models.Email.findOne({ post_id: post.id }, { transacting });
  const sendingJobs = () =>
    dispatch.getCalls().filter((call) => call.args[0] instanceof SendEmailJob);

  it('rolls back publication when the email insert fails and allows a retry', async function () {
    const addEmail = sinon.stub(models.Email, 'add').rejects(new Error('Email insert failed'));
    const publishEvents = sinon.spy(events, 'emit');
    await agent
      .put(`posts/${post.id}/?newsletter=${newsletter.slug}`)
      .body({ posts: [{ status: 'published', updated_at: post.get('updated_at').toISOString() }] })
      .expectStatus(500);
    assert.equal((await readPost()).get('status'), 'draft');
    assert.equal(await readEmail(), null);
    assert.equal(sendingJobs().length, 0);
    assert.equal(publishEvents.calledWith('post.published'), false);

    addEmail.restore();
    await agent
      .put(`posts/${post.id}/?newsletter=${newsletter.slug}`)
      .body({ posts: [{ status: 'published', updated_at: post.get('updated_at').toISOString() }] })
      .expectStatus(200);
    assert.equal((await readPost()).get('status'), 'published');
    assert.equal((await readEmail()).get('status'), 'pending');
    assert.equal(sendingJobs().length, 1);
  });

  it('rolls back the post and inserted email when an outer transaction fails', async function () {
    await assert.rejects(
      models.Post.transaction(async (transacting: Knex.Transaction) => {
        await getPostsService().editPost(frame(transacting));
        assert.ok(await readEmail(transacting));
        assert.equal(sendingJobs().length, 0);
        throw new Error('Outer transaction failed');
      }),
      /Outer transaction failed/,
    );
    assert.equal((await readPost()).get('status'), 'draft');
    assert.equal(await readEmail(), null);
    assert.equal(sendingJobs().length, 0);
  });

  it('commits both records before scheduling the email', async function () {
    await models.Post.transaction(async (transacting: Knex.Transaction) => {
      await getPostsService().editPost(frame(transacting));
      assert.ok(await readEmail(transacting));
      assert.equal(sendingJobs().length, 0);
    });
    // Work after a caller's commit runs asynchronously.
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    assert.equal((await readPost()).get('status'), 'published');
    assert.equal((await readEmail()).get('status'), 'pending');
    assert.equal(sendingJobs().length, 1);
  });

  it('checks and emails the saved newsletter and audience when publishing a scheduled post', async function () {
    const publishedAt = new Date(Date.now() + 5 * 60 * 1000);
    await models.Post.edit({ status: 'scheduled', published_at: publishedAt }, frame().options);
    sinon.useFakeTimers({ now: publishedAt, toFake: ['Date'] });
    const checks = sinon.spy(EmailService.prototype, 'checkCanSendEmail');

    await getPostsService().editPost(
      frame(undefined, {
        newsletter: fixtureManager.get('newsletters', 1).slug,
        email_segment: 'status:free',
      }),
    );

    // Checked once, before the save, so nothing queries outside the publishing transaction
    sinon.assert.calledOnce(checks);
    assert.equal(checks.firstCall.args[0].id, newsletter.id);
    assert.equal(checks.firstCall.args[1], 'all');
    const email = await readEmail();
    assert.equal((await readPost()).get('status'), 'published');
    assert.equal(email.get('newsletter_id'), newsletter.id);
    assert.equal(email.get('recipient_filter'), 'all');
    assert.equal(sendingJobs().length, 1);
  });

  it('creates one email when two publication requests overlap', async function () {
    await Promise.all([getPostsService().editPost(frame()), getPostsService().editPost(frame())]);
    assert.equal((await readPost()).get('status'), 'published');
    const emails = await models.Email.findAll({ filter: parseCondition(`post_id:'${post.id}'`) });
    assert.equal(emails.length, 1);
    assert.equal(sendingJobs().length, 1);
  });

  it('keeps a failed scheduled publication scheduled so the scheduler can retry', async function () {
    const publishedAt = new Date(Date.now() + 5 * 60 * 1000);
    await models.Post.edit({ status: 'scheduled', published_at: publishedAt }, frame().options);
    sinon.useFakeTimers({ now: publishedAt, toFake: ['Date'] });
    const addEmail = sinon.stub(models.Email, 'add').rejects(new Error('Scheduled insert failed'));
    const options = { id: post.id, context: { internal: true } };
    await assert.rejects(
      scheduling.publish('posts', post.id, true, options),
      /Scheduled insert failed/,
    );
    assert.equal((await readPost()).get('status'), 'scheduled');
    assert.equal(await readEmail(), null);
    assert.equal(sendingJobs().length, 0);
    addEmail.restore();
    await scheduling.publish('posts', post.id, true, options);
    assert.equal((await readPost()).get('status'), 'published');
    assert.ok(await readEmail());
    assert.equal(sendingJobs().length, 1);
  });

  it('publishes before retrying a failed email and rejects if scheduling the retry fails', async function () {
    await getPostsService().editPost(frame());
    await models.Post.edit({ status: 'draft' }, { id: post.id, context: { internal: true } });
    await (await readEmail()).save({ status: 'failed', error: 'Send failed' }, { patch: true });
    dispatch.throws(new Error('Scheduling retry failed'));

    await assert.rejects(getPostsService().editPost(frame()), /Scheduling retry failed/);

    const email = await readEmail();
    assert.equal((await readPost()).get('status'), 'published');
    assert.equal(email.get('status'), 'failed');
    assert.equal(email.get('error'), 'Send failed');
  });

  it('retries a failed email once a caller-owned transaction commits', async function () {
    await getPostsService().editPost(frame());
    await models.Post.edit({ status: 'draft' }, { id: post.id, context: { internal: true } });
    await (await readEmail()).save({ status: 'failed' }, { patch: true });
    dispatch.resetHistory();

    await models.Post.transaction(async (transacting: Knex.Transaction) => {
      await getPostsService().editPost(frame(transacting));
      assert.equal((await readEmail(transacting)).get('status'), 'failed');
    });

    await vi.waitFor(() => {
      assert.equal(sendingJobs().length, 1);
    });
    assert.equal((await readEmail()).get('status'), 'pending');
  });

  describe('a bulk action and another request reaching the same post', function () {
    const held = () => {
      let release!: () => void;
      const promise = new Promise<void>((resolve) => {
        release = resolve;
      });
      return { promise, release };
    };
    const untilAnotherTransactionWaitsForThePostLock = () =>
      vi.waitFor(
        async () => assert.equal(await transactionsWaitingOn(db.knex, 'posts', post.id), 1),
        { timeout: 5000 },
      );

    const scheduleForNow = async () => {
      const publishedAt = new Date(Date.now() + 5 * 60 * 1000);
      await models.Post.edit({ status: 'scheduled', published_at: publishedAt }, frame().options);
      sinon.useFakeTimers({ now: publishedAt, toFake: ['Date'] });
    };
    const publishScheduled = async (): Promise<{ status: string }[]> => {
      const key = await models.Integration.getApiKeyBySlug('ghost-scheduler', 'admin');
      const token = getSignedAdminToken({
        publishedAt: new Date().toISOString(),
        apiUrl: '/admin/',
        key,
      });
      const { body } = await agent
        .put(`schedules/posts/${post.id}/?token=${token}`)
        .expectStatus(200);
      return body.posts;
    };
    const unscheduleInBulk = async (): Promise<{ successful: number; unsuccessful: number }> => {
      const { body } = await agent
        .put(`posts/bulk/?filter=${encodeURIComponent(`id:'${post.id}'`)}`)
        .body({ bulk: { action: 'unschedule' } })
        .expectStatus(200);
      return body.bulk.meta.stats;
    };

    it('keeps the post published and emailed when the publication locks it first', async function () {
      await scheduleForNow();
      const locked = held();
      const resumed = held();
      const onSaving = models.Post.prototype.onSaving;
      sinon.stub(models.Post.prototype, 'onSaving').callsFake(async function (
        this: unknown,
        ...args: unknown[]
      ) {
        locked.release();
        await resumed.promise;
        return onSaving.apply(this, args);
      });

      const publication = publishScheduled();
      await locked.promise;
      const unscheduling = unscheduleInBulk();
      try {
        await untilAnotherTransactionWaitsForThePostLock();
      } finally {
        resumed.release();
        await Promise.allSettled([publication, unscheduling]);
      }
      const [published, unscheduled] = await Promise.all([publication, unscheduling]);

      assert.deepEqual(
        published.map(({ status }) => status),
        ['published'],
      );
      assert.deepEqual(unscheduled, { successful: 0, unsuccessful: 0 });
      const saved = await readPost();
      assert.equal(saved.get('status'), 'published');
      assert.equal(saved.get('newsletter_id'), newsletter.id);
      assert.equal((await readEmail()).get('status'), 'pending');
      await vi.waitFor(() => {
        assert.equal(sendingJobs().length, 1);
      });
    });

    it('leaves the post a draft with no email when the bulk unschedule locks it first', async function () {
      await scheduleForNow();
      const locked = held();
      const resumed = held();
      const { lockForUpdate } = models.Post;
      sinon.stub(models.Post, 'lockForUpdate').callsFake(async function (
        this: unknown,
        ...args: unknown[]
      ) {
        const rows = await lockForUpdate.apply(this, args);
        locked.release();
        await resumed.promise;
        return rows;
      });

      const unscheduling = unscheduleInBulk();
      await locked.promise;
      const publication = publishScheduled();
      try {
        await untilAnotherTransactionWaitsForThePostLock();
      } finally {
        resumed.release();
        await Promise.allSettled([unscheduling, publication]);
      }
      const [unscheduled, published] = await Promise.all([unscheduling, publication]);

      assert.deepEqual(unscheduled, { successful: 1, unsuccessful: 0 });
      assert.deepEqual(
        published.map(({ status }) => status),
        [],
      );
      const saved = await readPost();
      assert.equal(saved.get('status'), 'draft');
      assert.equal(saved.get('newsletter_id'), null);
      assert.equal(await readEmail(), null);
      assert.equal(sendingJobs().length, 0);
    });

    it('leaves out a post that a single edit unpublished before the bulk unpublish locked it', async function () {
      const published = await models.Post.edit(
        { status: 'published' },
        { id: post.id, context: { internal: true } },
      );
      const unpublish = async (): Promise<{ status: string }[]> => {
        const { body } = await agent
          .put(`posts/${post.id}/`)
          .body({
            posts: [{ status: 'draft', updated_at: published.get('updated_at').toISOString() }],
          })
          .expectStatus(200);
        return body.posts;
      };
      const unpublishInBulk = async (): Promise<{ successful: number; unsuccessful: number }> => {
        const { body } = await agent
          .put(`posts/bulk/?filter=${encodeURIComponent(`id:'${post.id}'`)}`)
          .body({ bulk: { action: 'unpublish' } })
          .expectStatus(200);
        return body.bulk.meta.stats;
      };
      const recordedActions = async (): Promise<unknown[]> => {
        const filter = `resource_type:post+resource_id:'${post.id}'`;
        const { body } = await agent
          .get(`actions/?filter=${encodeURIComponent(filter)}`)
          .expectStatus(200);
        return body.actions;
      };
      const dispatched = sinon.spy(DomainEvents, 'dispatch');
      const locked = held();
      const resumed = held();
      const onSaving = models.Post.prototype.onSaving;
      sinon.stub(models.Post.prototype, 'onSaving').callsFake(async function (
        this: unknown,
        ...args: unknown[]
      ) {
        locked.release();
        await resumed.promise;
        return onSaving.apply(this, args);
      });

      const edit = unpublish();
      await locked.promise;
      const unpublishing = unpublishInBulk();
      try {
        await untilAnotherTransactionWaitsForThePostLock();
      } finally {
        resumed.release();
        await Promise.allSettled([edit, unpublishing]);
      }
      const [edited, unpublished] = await Promise.all([edit, unpublishing]);

      assert.deepEqual(
        edited.map(({ status }) => status),
        ['draft'],
      );
      assert.deepEqual(unpublished, { successful: 0, unsuccessful: 0 });
      assert.deepEqual(
        dispatched
          .getCalls()
          .map((call) => call.args[0])
          .filter((event) => event instanceof PostsBulkUnpublishedEvent)
          .map((event) => event.data),
        [[]],
      );
      await vi.waitFor(async () => {
        assert.equal((await recordedActions()).length, 1);
      });
    });
  });
});
