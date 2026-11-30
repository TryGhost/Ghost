import assert from 'node:assert/strict';
import sinon from 'sinon';
import { IncorrectUsageError } from '@tryghost/errors';
import { pipeline } from '@tryghost/api-framework';

const config = require('../../../../../core/shared/config');
const settingsCache = require('../../../../../core/shared/settings-cache');
const db = require('../../../../../core/server/data/db');
const urlService = require('../../../../../core/server/services/url');
const adapterManager = require('../../../../../core/server/services/adapter-manager').default;
const TinybirdServiceWrapper = require('../../../../../core/server/services/tinybird');
const requestExternal = require('../../../../../core/server/lib/request-external');
// Use the same CommonJS class object the root constructs with.
const StatsService = require('../../../../../core/server/services/stats/stats-service');
const models = require('../../../../../core/server/models');

const ROOT_PATH = require.resolve('../../../../../core/server/services/stats');
const ENDPOINT_PATH = require.resolve('../../../../../core/server/api/endpoints/stats');
// The routes that count a batch of posts, which answer only for the posts the caller lists
const BATCH_COUNTS = ['postsVisitorCounts', 'postsMemberCounts'];
const QUERY_SERVICES = ['mrr', 'members', 'subscriptions', 'referrers', 'posts', 'content'];

type Root = (typeof import('../../../../../core/server/services/stats'))['default'];
type EndpointCache = {
  get(key: string, fetchData: () => Promise<unknown>): Promise<unknown>;
  set(key: string, value: unknown): Promise<unknown>;
};
type EndpointMethod = { cache: EndpointCache; query(frame?: object): Promise<unknown> };
type TinybirdClient = {
  buildRequest(pipe: string): { url: string; options: { headers: { Authorization: string } } };
  fetch(pipe: string): Promise<unknown>;
};

describe('Stats service root', function () {
  const sandbox = sinon.createSandbox();
  const modulePaths = [ROOT_PATH, ENDPOINT_PATH];
  let savedModules: Map<string, NodeJS.Module | undefined>;
  let savedTinybirdInstance: unknown;
  let getConfig: sinon.SinonStub;
  let getSetting: sinon.SinonStub;
  let getAdapter: sinon.SinonStub;
  let tinybirdInit: sinon.SinonStub;
  let cache: object;
  let tinybirdInstance: { getToken: sinon.SinonStub };

  function loadRoot(): Root {
    return require(ROOT_PATH).default;
  }

  function loadEndpoint(): Record<string, EndpointMethod> {
    const controller = require(ENDPOINT_PATH);
    return Object.fromEntries(
      Object.entries(controller).filter(([, value]) => typeof value === 'object' && value !== null),
    ) as Record<string, EndpointMethod>;
  }

  // Builds the endpoint's methods through the real API pipeline, with permissions
  // allowed and the query result passed straight through as the response.
  function buildAdminMethods() {
    return pipeline(require(ENDPOINT_PATH), {
      permissions: { handle: sandbox.stub().resolves() },
      serializers: {
        output: {
          default: {
            all(response: unknown, _apiConfig: unknown, frame: { response: unknown }) {
              frame.response = response;
            },
          },
        },
      },
    });
  }

  beforeEach(function () {
    // The unit project shares one module registry: load a fresh root per
    // test and restore the original for the files that captured it.
    savedModules = new Map(modulePaths.map((path) => [path, require.cache[path]]));
    for (const path of modulePaths) {
      delete require.cache[path];
    }
    savedTinybirdInstance = TinybirdServiceWrapper.instance;
    getConfig = sandbox.stub(config, 'get').callThrough();
    getConfig.withArgs('hostSettings:statsCache:enabled').returns(false);
    getConfig.withArgs('tinybird:stats').returns(null);
    getSetting = sandbox.stub(settingsCache, 'get').callThrough();
    getSetting.withArgs('web_analytics_enabled').returns(false);
    getSetting.withArgs('site_uuid').returns('site-a');
    cache = { get: sandbox.stub(), set: sandbox.stub() };
    getAdapter = sandbox.stub(adapterManager, 'getAdapter').returns(cache);
    tinybirdInstance = { getToken: sandbox.stub().returns({ token: 'token-a' }) };
    tinybirdInit = sandbox.stub(TinybirdServiceWrapper, 'init').callsFake(() => {
      TinybirdServiceWrapper.instance = tinybirdInstance;
    });
  });

  afterEach(function () {
    sandbox.restore();
    TinybirdServiceWrapper.instance = savedTinybirdInstance;
    for (const [path, saved] of savedModules) {
      delete require.cache[path];
      if (saved) {
        require.cache[path] = saved;
      }
    }
  });

  it('guards the service until init has resolved', async function () {
    const root = loadRoot();
    assert.throws(() => root.service, IncorrectUsageError);

    const pending = root.init();

    // Nothing is published while init is in flight, unlike the former wrapper.
    assert.throws(() => root.service, IncorrectUsageError);
    assert.equal(await pending, undefined);
    assert.ok(root.service.api instanceof StatsService);
  });

  it('publishes one Stats API over the shared database and URL service', async function () {
    const root = loadRoot();

    await root.init();

    const { api, cache: published } = root.service;
    assert.ok(api instanceof StatsService);
    assert.equal(published, null);
    for (const name of QUERY_SERVICES) {
      assert.equal(api[name].knex, db.knex, `${name} queries the shared connection`);
    }
    assert.equal(api.posts.urlService, urlService);
    assert.equal(api.content.urlService, urlService);
    assert.equal(api.posts.tinybirdClient, null);
    assert.equal(api.content.tinybirdClient, null);
  });

  it('leaves the cache unset when the host stats cache is disabled', async function () {
    const root = loadRoot();

    await root.init();

    sinon.assert.notCalled(getAdapter);
    assert.equal(root.service.cache, null);
  });

  it('publishes the cache:stats adapter with the API when the host stats cache is enabled', async function () {
    getConfig.withArgs('hostSettings:statsCache:enabled').returns(true);
    const root = loadRoot();

    await root.init();

    sinon.assert.calledOnceWithExactly(getAdapter, 'cache:stats');
    assert.equal(root.service.cache, cache);
    assert.ok(root.service.api instanceof StatsService);
  });

  it('retains the first aggregate on repeated init, even once the cache is enabled', async function () {
    const root = loadRoot();
    await root.init();
    const aggregate = root.service;
    getConfig.withArgs('hostSettings:statsCache:enabled').returns(true);

    assert.equal(await root.init(), undefined);

    assert.equal(root.service, aggregate);
    assert.equal(root.service.cache, null);
    sinon.assert.notCalled(getAdapter);
  });

  it('rejects init without publishing when the database connection is unavailable, then allows a retry', async function () {
    const failure = new Error('Database unavailable');
    const connection = Object.getOwnPropertyDescriptor(db, 'knex');
    assert.ok(connection);
    const root = loadRoot();
    Object.defineProperty(db, 'knex', {
      configurable: true,
      enumerable: true,
      get() {
        throw failure;
      },
    });

    try {
      await assert.rejects(root.init(), (error: unknown) => error === failure);
      assert.throws(() => root.service, IncorrectUsageError);
    } finally {
      Object.defineProperty(db, 'knex', connection);
    }

    assert.equal(await root.init(), undefined);
    assert.ok(root.service.api instanceof StatsService);
    assert.equal(root.service.api.mrr.knex, db.knex);
  });

  it('rejects init without publishing when the cache adapter fails, then retries the whole aggregate', async function () {
    getConfig.withArgs('hostSettings:statsCache:enabled').returns(true);
    const failure = new Error('Cache unavailable');
    getAdapter.onFirstCall().throws(failure);
    const root = loadRoot();

    await assert.rejects(root.init(), (error: unknown) => error === failure);

    // The former wrapper kept a cacheless API after this failure; the
    // aggregate is now published atomically or not at all.
    assert.throws(() => root.service, IncorrectUsageError);

    assert.equal(await root.init(), undefined);
    assert.ok(root.service.api instanceof StatsService);
    assert.equal(root.service.cache, cache);
    sinon.assert.calledTwice(getAdapter);
  });

  it('lets the Admin stats endpoint load before init and resolves the cache and API per request', async function () {
    getConfig.withArgs('hostSettings:statsCache:enabled').returns(true);
    const root = loadRoot();

    // The Admin routes load the endpoint before boot initializes Stats.
    const endpoint = loadEndpoint();
    const names = Object.keys(endpoint);
    assert.ok(names.includes('subscriptions'));
    const statsCache = endpoint.subscriptions.cache;
    assert.ok(statsCache);
    for (const name of names) {
      if (name.startsWith('comments')) {
        assert.ok(endpoint[name].cache, `${name} uses a stats cache`);
      } else if (BATCH_COUNTS.includes(name)) {
        // Cached in its query instead, keyed on the posts it counts
        assert.equal(endpoint[name].cache, undefined, name);
      } else if (name !== 'newsletterBasicStats') {
        assert.equal(endpoint[name].cache, statsCache, `${name} uses the shared stats cache`);
      }
    }
    await assert.rejects(endpoint.subscriptions.query(), IncorrectUsageError);

    await root.init();
    const history = { data: [] };
    const fetchData = sandbox.stub().resolves(history);
    const adapter = root.service.cache as { get: sinon.SinonStub; set: sinon.SinonStub };
    adapter.get.resolves(history);
    assert.equal(await statsCache.get('key', fetchData), history);
    sinon.assert.calledOnceWithExactly(adapter.get, 'key', fetchData);
    sinon.assert.notCalled(fetchData);
    await statsCache.set('key', history);
    sinon.assert.calledOnceWithExactly(adapter.set, 'key', history);

    const getSubscriptionCountHistory = sandbox
      .stub(root.service.api, 'getSubscriptionCountHistory')
      .resolves(history);
    assert.equal(await endpoint.subscriptions.query(), history);
    sinon.assert.calledOnce(getSubscriptionCountHistory);
    assert.equal(getSubscriptionCountHistory.firstCall.thisValue, root.service.api);

    // Each request reads the API and the cache from the aggregate.
    const replacement = { getSubscriptionCountHistory: sandbox.stub().resolves(history) };
    root.service.api = replacement;
    assert.equal(await endpoint.subscriptions.query(), history);
    sinon.assert.calledOnce(replacement.getSubscriptionCountHistory);
    sinon.assert.calledOnce(getSubscriptionCountHistory);

    // Without a cache every lookup misses, so the pipeline runs the query once
    // itself, and nothing is stored.
    root.service.cache = null;
    assert.equal(await statsCache.get('key', fetchData), undefined);
    sinon.assert.notCalled(fetchData);
    assert.equal(await statsCache.set('key', history), undefined);
    sinon.assert.calledOnce(adapter.get);
    sinon.assert.calledOnce(adapter.set);
  });

  it('caches a stats request built by the API pipeline when the stats cache is enabled', async function () {
    getConfig.withArgs('hostSettings:statsCache:enabled').returns(true);
    const root = loadRoot();
    // The pipeline builds the method from the controller before boot initializes Stats.
    const api = buildAdminMethods();
    await root.init();
    const history = { data: ['subscriptions'] };
    const query = sandbox.stub(root.service.api, 'getSubscriptionCountHistory').resolves(history);
    const adapter = root.service.cache as { get: sinon.SinonStub; set: sinon.SinonStub };

    adapter.get.resolves(undefined);
    assert.deepEqual(await api.subscriptions(), history);
    sinon.assert.calledOnce(query);
    sinon.assert.calledOnce(adapter.get);
    sinon.assert.calledOnceWithExactly(adapter.set, adapter.get.firstCall.args[0], history);

    adapter.get.resolves(history);
    assert.deepEqual(await api.subscriptions(), history);
    sinon.assert.calledOnce(query);
  });

  it('counts a batch only for the posts the caller lists, cached on those posts', async function () {
    getConfig.withArgs('hostSettings:statsCache:enabled').returns(true);
    const root = loadRoot();
    const endpoint = loadEndpoint();
    await root.init();
    const adapter = root.service.cache as { get: sinon.SinonStub; set: sinon.SinonStub };
    const entries = new Map<string, unknown>();
    adapter.get.callsFake(async (key: string) => entries.get(key));
    adapter.set.callsFake(async (key: string, value: unknown) => entries.set(key, value));
    const listed = new Set(['listed']);
    const findAll = sandbox.stub(models.Post, 'findAll').callsFake(async (options: unknown) => ({
      models: [...listed]
        .filter((id) => (options as { filter: string }).filter.includes(`'${id}'`))
        .map((id) => ({ get: () => id })),
    }));
    const counts = sandbox
      .stub(root.service.api, 'getPostsMemberCounts')
      .callsFake(async (ids: unknown) =>
        Object.fromEntries((ids as string[]).map((id) => [id, {}])),
      );
    const frame = (postIds: unknown[], user: string) => ({
      data: { postIds },
      options: { context: { user } },
    });

    assert.deepEqual(
      await endpoint.postsMemberCounts.query(frame(['listed', 'unlisted', "x']"], 'a')),
      { data: [{ listed: {} }] },
    );
    sinon.assert.calledOnceWithExactly(counts, ['listed']);
    // The posts are found as the caller's list finds them, with the caller's context
    assert.deepEqual(findAll.firstCall.args[0].context, { user: 'a' });
    assert.match(
      findAll.firstCall.args[0].filter,
      /^id:\['listed','unlisted'\]\+type:\[post,page\]/,
    );

    // Another caller who lists the same posts shares the cached counts
    await endpoint.postsMemberCounts.query(frame(['listed'], 'b'));
    sinon.assert.calledOnce(counts);

    // One who lists more posts gets counts of its own
    listed.add('unlisted');
    assert.deepEqual(await endpoint.postsMemberCounts.query(frame(['listed', 'unlisted'], 'c')), {
      data: [{ listed: {}, unlisted: {} }],
    });
    sinon.assert.calledTwice(counts);
  });

  const commentsStatsMethods = [
    ['commentsOverview', 'getCommentsOverview'],
    ['commentsTopPosts', 'getCommentsTopPosts'],
    ['commentsTopCommenters', 'getCommentsTopCommenters'],
  ] as const;

  async function cachedCommentsStatsApi() {
    getConfig.withArgs('hostSettings:statsCache:enabled').returns(true);
    const root = loadRoot();
    const api = buildAdminMethods();
    await root.init();
    const adapter = root.service.cache as { get: sinon.SinonStub; set: sinon.SinonStub };
    const entries = new Map<string, unknown>();
    adapter.get.callsFake(async (key: string) => entries.get(key));
    adapter.set.callsFake(async (key: string, response: unknown) => entries.set(key, response));
    return { root, api, entries };
  }

  const commentsStatsRange = { date_from: '2026-11-01', date_to: '2026-11-03', timezone: 'UTC' };

  it('caches comment stats per filter when host caching is enabled', async function () {
    const { root, api, entries } = await cachedCommentsStatsApi();

    for (const [name, method] of commentsStatsMethods) {
      const query = sandbox.stub(root.service.api, method).callsFake(async (options: unknown) => ({
        data: [{ filter: (options as { filter?: string }).filter }],
      }));
      const expected = (filter?: string) => ({ data: [{ filter }], meta: { filters: true } });

      for (const filter of [undefined, 'post_id:post_a', 'post_id:post_b', 'count.reports:0']) {
        const options = filter ? { ...commentsStatsRange, filter } : commentsStatsRange;
        assert.deepEqual(await api[name](options), expected(filter));
        assert.deepEqual(await api[name](options), expected(filter));
      }

      assert.equal(query.callCount, 4, `${name} runs each filter once`);
    }

    assert.equal(entries.size, 12);
  });

  it('bypasses the host cache for comment stats filtered on status', async function () {
    const { root, api, entries } = await cachedCommentsStatsApi();

    for (const [name, method] of commentsStatsMethods) {
      let published = 1;
      const query = sandbox.stub(root.service.api, method).callsFake(async () => ({
        data: [{ comments: published }],
      }));
      const expected = (comments: number) => ({ data: [{ comments }], meta: { filters: true } });

      for (const filter of ['status:published', `post_id:post_a+(status:hidden,member_id:m)`]) {
        const filtered = { ...commentsStatsRange, filter };
        published = 1;
        assert.deepEqual(await api[name](filtered), expected(1));
        published = 0; // Hide
        assert.deepEqual(await api[name](filtered), expected(0));
      }

      assert.equal(query.callCount, 4);
    }

    assert.equal(entries.size, 0, 'status-filtered responses never reach the host cache');
  });

  it('runs a stats request built by the API pipeline once per call without a stats cache', async function () {
    const root = loadRoot();
    const api = buildAdminMethods();
    await root.init();
    assert.equal(root.service.cache, null);
    const history = { data: ['subscriptions'] };
    const query = sandbox.stub(root.service.api, 'getSubscriptionCountHistory').resolves(history);

    assert.deepEqual(await api.subscriptions(), history);
    sinon.assert.calledOnce(query);
    assert.deepEqual(await api.subscriptions(), history);
    sinon.assert.calledTwice(query);

    // An empty response is not mistaken for a cache hit and run a second time.
    query.resetHistory();
    query.resolves(null);
    assert.equal(await api.subscriptions(), null);
    sinon.assert.calledOnce(query);
  });

  it('caches unpaginated newsletter stats but bypasses the cache for period pages', async function () {
    getConfig.withArgs('hostSettings:statsCache:enabled').returns(true);
    const root = loadRoot();
    await root.init();
    const endpoint = loadEndpoint().newsletterBasicStats;
    const basicCache = endpoint.cache as {
      get(key: string, getResponse: () => unknown): unknown;
      set(key: string, response: object): unknown;
    };
    const cacheStubs = cache as { get: sinon.SinonStub; set: sinon.SinonStub };
    const response = { stats: [] };
    const getResponse = sandbox.stub().resolves(response);
    cacheStubs.get.resolves(response);
    cacheStubs.set.resolves();

    const topKey = JSON.stringify({ method: 'getNewsletterBasicStats', options: { limit: 20 } });
    assert.equal(await basicCache.get(topKey, getResponse), response);
    await basicCache.set(topKey, response);
    sinon.assert.calledOnceWithExactly(cacheStubs.get, topKey, getResponse);
    sinon.assert.calledOnceWithExactly(cacheStubs.set, topKey, response);

    for (const page of [1, 2]) {
      const pageKey = JSON.stringify({
        method: 'getNewsletterBasicStats',
        options: { limit: 50, page },
      });
      assert.equal(await basicCache.get(pageKey, getResponse), undefined);
      await basicCache.set(pageKey, response);
    }
    sinon.assert.calledOnce(cacheStubs.get);
    sinon.assert.calledOnce(cacheStubs.set);
  });

  it('separates strict click requests from legacy requests in the API and cache', async function () {
    const root = loadRoot();
    await root.init();
    const clicks = sandbox
      .stub(root.service.api.posts, 'getNewsletterClickStats')
      .resolves({ data: [] });
    const endpoint = loadEndpoint().newsletterClickStats as EndpointMethod & {
      options: string[];
      generateCacheKeyData(frame: object): unknown;
    };
    const options = { newsletter_id: 'newsletter-1', post_ids: 'post-1' };
    const strict = { ...options, fail_on_error: 'true' };
    assert.ok(endpoint.options.includes('fail_on_error'));
    assert.notDeepEqual(
      endpoint.generateCacheKeyData({ options }),
      endpoint.generateCacheKeyData({ options: strict }),
    );
    await endpoint.query({ options });
    await endpoint.query({ options: strict });
    await endpoint.query({ options: { ...options, fail_on_error: true } });
    assert.deepEqual(clicks.firstCall.args, ['newsletter-1', 'post-1', false]);
    assert.deepEqual(clicks.secondCall.args, ['newsletter-1', 'post-1', true]);
    assert.deepEqual(clicks.thirdCall.args, ['newsletter-1', 'post-1', true]);
  });

  it.each([
    { webAnalytics: false, configured: true, initialized: true },
    { webAnalytics: false, configured: false, initialized: false },
    { webAnalytics: true, configured: false, initialized: true },
  ])(
    'initializes Tinybird for the enabled analytics source and creates a query client only for web analytics: %j',
    async function ({ webAnalytics, configured, initialized }) {
      getSetting.withArgs('web_analytics_enabled').returns(webAnalytics);
      getConfig
        .withArgs('tinybird:stats')
        .returns(configured ? { endpoint: 'https://stats.example' } : null);
      const root = loadRoot();

      await root.init();

      sinon.assert.callCount(tinybirdInit, initialized ? 1 : 0);
      assert.equal(Boolean(root.service.api.posts.tinybirdClient), webAnalytics);
      assert.equal(Boolean(root.service.api.content.tinybirdClient), webAnalytics);
    },
  );

  it('shares one query client that keeps the Tinybird instance from init but rereads config and settings', async function () {
    getSetting.withArgs('web_analytics_enabled').returns(true);
    getConfig.withArgs('tinybird:stats').returns({ endpoint: 'https://stats-a.example' });
    const root = loadRoot();

    await root.init();

    sinon.assert.calledOnce(tinybirdInit);
    const client: TinybirdClient = root.service.api.posts.tinybirdClient;
    assert.ok(client);
    assert.equal(root.service.api.content.tinybirdClient, client);
    const first = client.buildRequest('api_kpis');
    assert.equal(
      first.url,
      'https://stats-a.example/v0/pipes/api_kpis.json?site_uuid=site-a&ghost_client=server',
    );
    assert.equal(first.options.headers.Authorization, 'Bearer token-a');

    TinybirdServiceWrapper.instance = { getToken: () => ({ token: 'token-b' }) };
    getConfig.withArgs('tinybird:stats').returns({ endpoint: 'https://stats-b.example' });
    getSetting.withArgs('site_uuid').returns('site-b');

    const second = client.buildRequest('api_kpis');
    assert.equal(
      second.url,
      'https://stats-b.example/v0/pipes/api_kpis.json?site_uuid=site-b&ghost_client=server',
    );
    assert.equal(second.options.headers.Authorization, 'Bearer token-a');
  });

  it('sends query client requests through the shared external request client', async function () {
    getSetting.withArgs('web_analytics_enabled').returns(true);
    getConfig.withArgs('tinybird:stats').returns({ endpoint: 'https://stats-a.example' });
    const get = sandbox.stub(requestExternal, 'get').resolves({ body: { data: [{ visits: 3 }] } });
    const root = loadRoot();

    await root.init();

    const client: TinybirdClient = root.service.api.posts.tinybirdClient;
    assert.deepEqual(await client.fetch('api_kpis'), [{ visits: 3 }]);
    sinon.assert.calledOnce(get);
    const [url, options] = get.firstCall.args;
    assert.equal(
      url,
      'https://stats-a.example/v0/pipes/api_kpis.json?site_uuid=site-a&ghost_client=server',
    );
    assert.equal(options.headers.Authorization, 'Bearer token-a');
  });
});
