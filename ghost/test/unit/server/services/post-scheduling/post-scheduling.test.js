const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const sinon = require('sinon');
const moment = require('moment');
const logging = require('@tryghost/logging');
const testUtils = require('../../../../utils');
const { Post } = require('../../../../../core/server/models/post');
const events = require('../../../../../core/server/lib/common/events');
const { parseFilter } = require('../../../../../core/server/lib/filters');
const SchedulingDefault =
  require('../../../../../core/server/adapters/scheduling/scheduling-default').default;
const urlUtils = require('../../../../../core/shared/url-utils').default;
const { getSignedAdminToken } = require('../../../../../core/server/adapters/scheduling/utils');
const {
  getSchedulerIdempotencyKey,
} = require('../../../../../core/server/adapters/scheduling/get-scheduler-idempotency-key');
const PostScheduling =
  require('../../../../../core/server/services/post-scheduling/post-scheduling').default;
const nock = require('nock');
const adapterManager =
  require('../../../../../core/legacy-registry/adapter-manager').getAdapterManager();
const api = require('../../../../../core/server/api').endpoints;
const postScheduling = require('../../../../../core/server/services/posts/post-scheduling');

describe('PostScheduling', function () {
  let adapter;
  let internalKeys;

  beforeEach(function () {
    adapter = new SchedulingDefault();
    // These tests only assert that schedule/unschedule are called with the
    // right arguments — they don't need the adapter to actually run. Stub
    // the internals that arm real setTimeout loops and fire real HTTP pings
    // (run = recursive 5-min loop, _execute = per-job ping timers,
    // _pingUrl = the got request). Otherwise the adapter leaves live timers
    // and in-flight requests behind that, under the shared module registry
    // (isolate: false), hang whichever file runs next in the worker — e.g.
    // scheduling-default's own real-HTTP pingUrl tests then time out.
    sinon.stub(adapter, 'run');
    sinon.stub(adapter, '_execute');
    sinon.stub(adapter, '_pingUrl').resolves();
    sinon.stub(adapterManager, 'getAdapter').returns(adapter);
    sinon.spy(adapter, 'schedule');
    sinon.spy(adapter, 'unschedule');

    internalKeys = new Map([
      ['ghost-scheduler', Promise.resolve({ id: 'integrationUniqueId', secret: 'aaaa' })],
    ]);
  });

  afterEach(function () {
    sinon.restore();
  });

  it('returns a no-op for an overlapping delivery before the active publish finishes', async function () {
    const post = {
      id: 'post-id',
      status: 'scheduled',
      published_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const pending = Promise.withResolvers();
    const read = sinon.stub().returns(pending.promise);
    const edit = sinon.stub().resolves({ posts: [{ ...post, status: 'published' }] });
    sinon.stub(api, 'posts').get(() => ({ read, edit }));
    const publish = () =>
      postScheduling.publish('posts', post.id, false, {
        id: post.id,
        context: { internal: true },
      });
    const active = publish();

    try {
      assert.deepEqual(await publish(), {
        scheduledResource: null,
        preScheduledResource: null,
      });
      sinon.assert.calledOnce(read);
      sinon.assert.notCalled(edit);
    } finally {
      pending.resolve({ posts: [post] });
      await active;
    }

    sinon.assert.calledOnce(edit);
  });

  describe('constructor', function () {
    // The constructor wires its handlers onto the shared events emitter, so
    // take off the ones it added, and the scheduler mocks it never reached
    const scheduleEvents = ['post', 'page'].flatMap((resource) =>
      ['scheduled', 'rescheduled', 'unscheduled'].map((event) => `${resource}.${event}`),
    );
    let listenersBefore;

    beforeEach(function () {
      listenersBefore = new Map(scheduleEvents.map((event) => [event, events.listeners(event)]));
    });

    afterEach(function () {
      for (const event of scheduleEvents) {
        for (const listener of events.listeners(event)) {
          if (!listenersBefore.get(event).includes(listener)) {
            events.removeListener(event, listener);
          }
        }
      }
      nock.cleanAll();
    });

    it('wires event handlers and starts the adapter', async function () {
      const post = Post.forge(
        testUtils.DataGenerator.forKnex.createPost({
          id: 1337,
          lexical: testUtils.DataGenerator.markdownToLexical('something'),
        }),
      );
      nock('http://scheduler.local:1111')
        .get(() => true)
        .query(true)
        .reply(200);
      nock('http://scheduler.local:1111')
        .post(() => true)
        .query(true)
        .reply(200);
      nock('http://scheduler.local:1111')
        .put(() => true)
        .query(true)
        .reply(200);

      new PostScheduling({ apiUrl: 'http://scheduler.local:1111/', internalKeys, adapter });

      events.emit('post.scheduled', post);
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });

      sinon.assert.calledOnce(adapter.schedule);
      const job = adapter.schedule.args[0][0];
      const signedAdminToken = getSignedAdminToken({
        publishedAt: post.get('published_at'),
        apiUrl: 'http://scheduler.local:1111/',
        key: { id: 'integrationUniqueId', secret: 'aaaa' },
      });
      const callbackUrl = `${urlUtils.urlJoin(
        'http://scheduler.local:1111/',
        'schedules',
        'posts',
        post.get('id'),
      )}/?token=${signedAdminToken}`;

      assert.equal(job.time, moment(post.get('published_at')).valueOf());
      assert.equal(job.url, callbackUrl);
      assert.equal(job.extra.httpMethod, 'PUT');
      assert.equal(job.extra.oldTime, null);
      assert.equal(
        job.extra.idempotencyKey,
        getSchedulerIdempotencyKey({
          namespace: 'post-scheduling',
          date: new Date(job.time),
          url: new URL(callbackUrl),
        }),
      );
    });
  });

  describe('idempotency key', function () {
    // Drives jobs through the boot rebuild rather than the event handlers so
    // no listeners pile up on the shared events emitter between tests.
    let scheduledPosts = [];

    beforeEach(function () {
      sinon.stub(Post, 'findAll').callsFake(({ filter }) => {
        return Promise.resolve(
          isDeepStrictEqual(filter.node, parseFilter('status:scheduled+type:post'))
            ? scheduledPosts
            : [],
        );
      });
    });

    function scheduledPost(overrides = {}) {
      return Post.forge(
        testUtils.DataGenerator.forKnex.createPost({
          id: 4242,
          lexical: testUtils.DataGenerator.markdownToLexical('something'),
          ...overrides,
        }),
      );
    }

    async function rebuildAndGetJob({ post, keys = internalKeys }) {
      scheduledPosts = [post];
      adapter.schedule.resetHistory();
      const service = new PostScheduling({
        apiUrl: 'http://scheduler.local:1111/',
        internalKeys: keys,
        adapter,
      });
      await service.rescheduleAll();
      sinon.assert.calledOnce(adapter.schedule);
      return adapter.schedule.args[0][0];
    }

    it('is the same when the same post is registered again for the same time', async function () {
      // Outcome: a persistent queue fed by a boot rebuild sees the second
      // registration as the job it already holds, not as a duplicate.
      const post = scheduledPost();

      const first = await rebuildAndGetJob({ post });
      const second = await rebuildAndGetJob({ post });

      assert(first.extra.idempotencyKey.startsWith('ghost-post-scheduling-'));
      assert.equal(first.extra.idempotencyKey, second.extra.idempotencyKey);
    });

    it('changes when the publish time changes', async function () {
      // Outcome: a reschedule registers a distinct job rather than deduping
      // against the job queued for the old time.
      const publishedAt = moment().add(1, 'day').toDate();

      const first = await rebuildAndGetJob({ post: scheduledPost({ published_at: publishedAt }) });
      const second = await rebuildAndGetJob({
        post: scheduledPost({ published_at: moment(publishedAt).add(1, 'hour').toDate() }),
      });

      assert.notEqual(first.extra.idempotencyKey, second.extra.idempotencyKey);
    });

    it('changes when the signing key changes', async function () {
      // Outcome: after a key rotation the re-signed callback is a distinct
      // job, so the unschedule of the old URL cannot take the new job with it.
      const post = scheduledPost();

      const first = await rebuildAndGetJob({ post });
      const second = await rebuildAndGetJob({
        post,
        keys: new Map([
          ['ghost-scheduler', Promise.resolve({ id: 'rotatedKeyId', secret: 'bbbb' })],
        ]),
      });

      assert.notEqual(first.extra.idempotencyKey, second.extra.idempotencyKey);
    });
  });

  describe('rescheduleAll', function () {
    function stubScheduledPost() {
      const post = Post.forge(
        testUtils.DataGenerator.forKnex.createPost({
          id: 4004,
          lexical: testUtils.DataGenerator.markdownToLexical('something'),
        }),
      );
      sinon.stub(Post, 'findAll').callsFake(({ filter }) => {
        return Promise.resolve(
          isDeepStrictEqual(filter.node, parseFilter('status:scheduled+type:post')) ? [post] : [],
        );
      });
      return post;
    }

    it('unschedules with the previous key and reschedules with the current key', async function () {
      stubScheduledPost();
      internalKeys = new Map([
        ['ghost-scheduler', Promise.resolve({ id: 'k1', secret: 'aaaabbbb' })],
      ]);

      const service = new PostScheduling({
        apiUrl: 'http://scheduler.local:1111/',
        internalKeys,
        adapter,
      });

      await service.rescheduleAll({ previousKey: { id: 'k1', secret: 'ccccdddd' } });

      sinon.assert.calledOnce(adapter.unschedule);
      sinon.assert.calledOnce(adapter.schedule);
      assert.notEqual(
        adapter.unschedule.args[0][0].url,
        adapter.schedule.args[0][0].url,
        'unschedule URL (signed with old key) must differ from schedule URL (signed with new key)',
      );
    });

    it('rotation tells the adapter to actually delete the stale queued job', async function () {
      // Outcome: rotation requests a real (non-bootstrap) unschedule of
      // the previous-key URL, so the adapter writes a tombstone and the
      // stale callback is suppressed at execution time. Without this,
      // the old URL keeps firing and the server logs 401s. SchedulingDefault's
      // own tests cover the tombstone semantics; here we verify
      // PostScheduling honours the contract.
      stubScheduledPost();
      internalKeys = new Map([
        ['ghost-scheduler', Promise.resolve({ id: 'k1', secret: 'aaaabbbb' })],
      ]);

      const service = new PostScheduling({
        apiUrl: 'http://scheduler.local:1111/',
        internalKeys,
        adapter,
      });
      await service.rescheduleAll({ previousKey: { id: 'k1', secret: 'ccccdddd' } });

      sinon.assert.calledOnce(adapter.unschedule);
      assert.equal(adapter.unschedule.args[0][1].bootstrap, false);
    });

    it('same-key rebuild marks unschedule as bootstrap so the new job survives', async function () {
      // Outcome: when no previousKey is supplied (boot), unschedule and
      // schedule use the same URL. For an adapter that has not declared it
      // dedupes by idempotency key, PostScheduling must still unschedule so a
      // persistent queue does not gain a duplicate per boot, and must mark it
      // as bootstrap so the default adapter skips the tombstone and the
      // about-to-be-scheduled job stays pingable.
      stubScheduledPost();
      internalKeys = new Map([
        ['ghost-scheduler', Promise.resolve({ id: 'k1', secret: 'aaaabbbb' })],
      ]);

      const service = new PostScheduling({
        apiUrl: 'http://scheduler.local:1111/',
        internalKeys,
        adapter,
      });
      await service.rescheduleAll();

      sinon.assert.calledOnce(adapter.unschedule);
      assert.equal(adapter.unschedule.args[0][1].bootstrap, true);
      sinon.assert.calledOnce(adapter.schedule);
      assert(adapter.unschedule.calledBefore(adapter.schedule));
    });

    it('boot rebuild only schedules when the adapter dedupes by idempotency key', async function () {
      // Outcome: the queued job and the reissued job share a URL and an
      // idempotency key, and the adapter has declared that it treats the
      // reissue as the job it already holds. There is nothing to delete, and
      // sending a delete anyway is what let a late delete cancel the freshly
      // registered job and drop the publish entirely.
      stubScheduledPost();
      adapter.dedupesByIdempotencyKey = true;
      internalKeys = new Map([
        ['ghost-scheduler', Promise.resolve({ id: 'k1', secret: 'aaaabbbb' })],
      ]);

      const service = new PostScheduling({
        apiUrl: 'http://scheduler.local:1111/',
        internalKeys,
        adapter,
      });
      await service.rescheduleAll();

      sinon.assert.notCalled(adapter.unschedule);
      sinon.assert.calledOnce(adapter.schedule);
      assert(adapter.schedule.args[0][0].extra.idempotencyKey);
    });

    it('logs and skips a post with an invalid published_at instead of throwing', async function () {
      // Outcome: one bad row can no longer abort boot; the valid posts
      // around it are still scheduled.
      const createPost = (overrides) =>
        Post.forge(
          testUtils.DataGenerator.forKnex.createPost({
            lexical: testUtils.DataGenerator.markdownToLexical('something'),
            ...overrides,
          }),
        );
      const valid = [createPost({ id: 5001 }), createPost({ id: 5004 })];
      const invalid = [
        createPost({ id: 5002, published_at: null }),
        createPost({ id: 5003, published_at: new Date(Number.NaN) }),
      ];
      sinon.stub(Post, 'findAll').callsFake(({ filter }) => {
        return Promise.resolve(
          isDeepStrictEqual(filter.node, parseFilter('status:scheduled+type:post'))
            ? [valid[0], ...invalid, valid[1]]
            : [],
        );
      });
      const logError = sinon.stub(logging, 'error');
      adapter.dedupesByIdempotencyKey = true;

      const service = new PostScheduling({
        apiUrl: 'http://scheduler.local:1111/',
        internalKeys,
        adapter,
      });
      await service.rescheduleAll();

      sinon.assert.calledTwice(adapter.schedule);
      assert.deepEqual(
        adapter.schedule.args.map(([job]) => job.time),
        valid.map((post) => moment(post.get('published_at')).valueOf()),
      );
      sinon.assert.calledTwice(logError);
      assert.deepEqual(
        logError.args.map(([data]) => [data.event.name, data.resource, data.id]),
        [
          ['post-scheduling.reschedule-all.error', 'post', 5002],
          ['post-scheduling.reschedule-all.error', 'post', 5003],
        ],
      );
    });

    it('rotation still unschedules when the adapter dedupes by idempotency key', async function () {
      // Outcome: the flag only relaxes the same-key boot rebuild. Jobs signed
      // under the previous key have different URLs and keys, so the adapter
      // cannot dedupe them away and they must be removed explicitly.
      stubScheduledPost();
      adapter.dedupesByIdempotencyKey = true;
      internalKeys = new Map([
        ['ghost-scheduler', Promise.resolve({ id: 'k1', secret: 'aaaabbbb' })],
      ]);

      const service = new PostScheduling({
        apiUrl: 'http://scheduler.local:1111/',
        internalKeys,
        adapter,
      });
      await service.rescheduleAll({ previousKey: { id: 'k1', secret: 'ccccdddd' } });

      sinon.assert.calledOnce(adapter.unschedule);
      assert.equal(adapter.unschedule.args[0][1].bootstrap, false);
      sinon.assert.calledOnce(adapter.schedule);
    });
  });
});
