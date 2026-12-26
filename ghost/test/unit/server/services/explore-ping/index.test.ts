import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { decode, type JwtPayload } from 'jsonwebtoken';
import sinon from 'sinon';
import { createLoggingFake } from '../../../../utils/logging-utils';
import { staticSigningKeys } from '../../../../utils/signing-keys';
import type {
  ExplorePingService as ExploreService,
  ExplorePingServiceDeps,
} from '../../../../../core/server/services/explore-ping/explore-ping-service';

// Use the same class and dependency objects as the CommonJS root.
const {
  ExplorePingService,
}: typeof import('../../../../../core/server/services/explore-ping/explore-ping-service') = require('../../../../../core/server/services/explore-ping/explore-ping-service');
const config = require('../../../../../core/shared/config');
const settingsCache = require('../../../../../core/shared/settings-cache');
const request = require('@tryghost/request');
// Read independently of the @tryghost/version module the service uses.
const expectedVersion = require('../../../../../package.json').version.split('+')[0];
const members = require('../../../../../core/server/services/members');
const statsRoot = require('../../../../../core/server/services/stats').default;
const models = require('../../../../../core/server/models');
const PostStats = require('../../../../../core/server/services/posts/stats/post-stats');
const POSTS_PATH =
  require.resolve('../../../../../core/server/services/posts/posts-service-instance');
const postsFactory = require(POSTS_PATH);
const ROOT_PATH = require.resolve('../../../../../core/server/services/explore-ping');
// The root reads the signing-keys root boot started; each test gets a fresh one.
const SIGNING_KEYS_PATH = require.resolve('../../../../../core/server/services/signing-keys');
const {
  SigningKeyService,
}: typeof import('../../../../../core/server/services/signing-keys/signing-key-service') = require('../../../../../core/server/services/signing-keys/signing-key-service');
const EXPLORE_URL = 'https://explore.example/update';
const exploreKey = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
}).privateKey;

type Root = (typeof import('../../../../../core/server/services/explore-ping'))['default'];
type Response = Awaited<ReturnType<ExplorePingServiceDeps['request']>>;

describe('explore-ping root', function () {
  const sandbox = sinon.createSandbox();
  let originalModules: Map<string, NodeJS.Module | undefined>;
  let root: Root;
  let createPosts: sinon.SinonSpy;
  let ping: sinon.SinonSpy<[], Promise<void>>;
  let getConfig: sinon.SinonStub;
  let getSetting: sinon.SinonStub;
  let totalPosts: sinon.SinonStub;
  let totalMembers: sinon.SinonStub;
  let info: sinon.SinonStub;
  let warn: sinon.SinonStub;
  let logging: ReturnType<typeof createLoggingFake>;
  let forPurpose: sinon.SinonStub;
  let signingKeysRoot: (typeof import('../../../../../core/server/services/signing-keys'))['default'];

  beforeEach(async function () {
    originalModules = new Map(
      [ROOT_PATH, POSTS_PATH, SIGNING_KEYS_PATH].map((path) => [path, require.cache[path]]),
    );
    delete require.cache[ROOT_PATH];
    delete require.cache[SIGNING_KEYS_PATH];
    sandbox.stub(SigningKeyService.prototype, 'check').resolves();
    forPurpose = sandbox
      .stub(SigningKeyService.prototype, 'forPurpose')
      .returns(staticSigningKeys(exploreKey));
    signingKeysRoot = require(SIGNING_KEYS_PATH).default;
    await signingKeysRoot.init({ logging: createLoggingFake() });
    createPosts = sandbox.spy(postsFactory);
    const postsModule = require.cache[POSTS_PATH];
    assert.ok(postsModule);
    require.cache[POSTS_PATH] = { ...postsModule, exports: createPosts };
    ping = sandbox.spy(ExplorePingService.prototype, 'ping');
    getConfig = sandbox.stub(config, 'get').callThrough();
    getConfig.withArgs('env').returns('production');
    getConfig.withArgs('url').returns('https://publication.example/');
    getConfig.withArgs('explore:update_url').returns(EXPLORE_URL);
    getSetting = sandbox.stub(settingsCache, 'get').callThrough();
    getSetting.withArgs('explore_ping').returns(false);
    getSetting.withArgs('explore_ping_growth').returns(true);
    getSetting.withArgs('stripe_connect_livemode').returns(true);
    getSetting.withArgs('site_uuid').returns('site-uuid');
    getSetting.withArgs('active_theme').returns('source');
    getSetting.withArgs('facebook').returns(null);
    getSetting.withArgs('twitter').returns(null);
    totalPosts = sandbox.stub(PostStats.prototype, 'getTotalPostsPublished').resolves(5);
    sandbox.stub(PostStats.prototype, 'getMostRecentlyPublishedPostDate').resolves(null);
    sandbox.stub(PostStats.prototype, 'getFirstPublishedPostDate').resolves(null);
    totalMembers = sandbox.stub(members.stats, 'getTotalMembers').resolves(7);
    // Boot awaits Stats before Explore; the root passes its ready aggregate.
    await statsRoot.init({
      logging: createLoggingFake(),
      adapterManager: require('../../../../../bootstrap/adapters').provideAdapterManager(),
    });
    sandbox.stub(statsRoot.service, 'api').value(null);
    logging = createLoggingFake();
    info = logging.info;
    warn = logging.warn;
    root = require(ROOT_PATH).default;
  });

  afterEach(async function () {
    try {
      await Promise.allSettled(ping.returnValues);
    } finally {
      sandbox.restore();
      for (const [path, original] of originalModules) {
        if (original) {
          require.cache[path] = original;
        } else {
          delete require.cache[path];
        }
      }
    }
  });

  for (const env of ['testing', 'testing-mysql', 'test', 'staging']) {
    it(`constructs with a fresh Posts service but does not ping in the ${env} environment`, async function () {
      getConfig.withArgs('env').returns(env);

      assert.equal(await root.init({ logging }), undefined);

      sinon.assert.calledOnce(createPosts);
      assert.equal(root.service.posts, createPosts.firstCall.returnValue);
      sinon.assert.notCalled(ping);
      sinon.assert.notCalled(totalPosts);
      sinon.assert.notCalled(info);
      sinon.assert.notCalled(warn);
    });
  }

  for (const env of ['production', 'development']) {
    it(`constructs with a fresh Posts service and pings in the ${env} environment`, async function () {
      getConfig.withArgs('env').returns(env);

      assert.equal(await root.init({ logging }), undefined);

      sinon.assert.calledOnce(createPosts);
      sinon.assert.calledOnce(ping);
      assert.equal(ping.firstCall.thisValue.posts, createPosts.firstCall.returnValue);
      // The disabled setting is read through the wired settings cache during the ping.
      sinon.assert.calledOnceWithExactly(info, 'Explore ping disabled');
      sinon.assert.notCalled(totalPosts);
      sinon.assert.notCalled(totalMembers);
      sinon.assert.notCalled(warn);
    });
  }

  for (const url of ['http://localhost:2368/', 'http://127.0.0.1:2368/']) {
    it(`constructs but does not ping for the local site URL ${url}`, async function () {
      getConfig.withArgs('url').returns(url);

      assert.equal(await root.init({ logging }), undefined);

      sinon.assert.calledOnce(createPosts);
      sinon.assert.notCalled(ping);
      sinon.assert.notCalled(info);
    });
  }

  it('retains one instance and pings once across repeated init', async function () {
    assert.equal(await root.init({ logging }), undefined);
    assert.equal(await root.init({ logging }), undefined);

    sinon.assert.calledOnce(createPosts);
    sinon.assert.calledOnce(ping);
    assert.equal(root.service, ping.firstCall.thisValue);
    assert.equal(root.service.posts, createPosts.firstCall.returnValue);
  });

  it('finishes init before payload and request completion, reading the shared Stats API when ready', async function () {
    getSetting.withArgs('explore_ping').returns(true);
    const posts = Promise.withResolvers<number>();
    const response = Promise.withResolvers<Response>();
    totalPosts.returns(posts.promise);
    let initialization: Promise<void> | undefined;
    try {
      let initialized = false;
      initialization = root.init({ logging }).then(() => {
        initialized = true;
      });
      void initialization.catch(() => {});
      sinon.assert.calledOnce(ping);
      const service = ping.firstCall.thisValue as ExploreService;
      const completion = ping.firstCall.returnValue;
      void completion.catch(() => {});
      let completed = false;
      void completion.then(
        () => {
          completed = true;
        },
        () => {},
      );

      const wiredRequest = service.request;
      const sent = Promise.withResolvers<void>();
      const send = sandbox.stub(service, 'request').callsFake(() => {
        sent.resolve();
        return response.promise;
      });
      assert.equal(wiredRequest, request);
      assert.equal(service.members, members);
      assert.equal(service.statsService, statsRoot.service);
      await setImmediate();
      assert.equal(initialized, true, 'Init waited for payload collection');
      assert.equal(completed, false);
      sinon.assert.notCalled(send);
      sinon.assert.notCalled(totalMembers);

      const getCurrentMrr = sandbox.stub().resolves([{ currency: 'gbp', mrr: 2500 }]);
      statsRoot.service.api = { mrr: { getCurrentMrr } };
      posts.resolve(5);
      // Signing reads the key asynchronously, so wait for the request itself
      await sent.promise;

      sinon.assert.calledOnceWithExactly(send, EXPLORE_URL, {
        method: 'POST',
        body: JSON.stringify({
          ghost: expectedVersion,
          site_uuid: 'site-uuid',
          url: 'https://publication.example/',
          theme: 'source',
          facebook: null,
          twitter: null,
          posts_total: 5,
          posts_last: null,
          posts_first: null,
          members_total: 7,
          mrr: [{ currency: 'gbp', mrr: 2500 }],
        }),
        headers: {
          'Content-Type': 'application/json',
          'X-Ghost-Explore-Token': sinon.match.string,
        },
      });
      // Signed with the explore purpose's key for the wired site URL, UUID and Explore URL
      sinon.assert.calledOnceWithExactly(forPurpose, 'explore');
      const headers = send.firstCall.args[1].headers as Record<string, string>;
      const claims = decode(headers['X-Ghost-Explore-Token']) as JwtPayload;
      assert.equal(claims.iss, 'https://publication.example/');
      assert.equal(claims.sub, 'site-uuid');
      assert.equal(claims.aud, EXPLORE_URL);
      sinon.assert.calledOnce(getCurrentMrr);
      assert.equal(completed, false, 'Ping finished before its request');

      response.resolve({ statusCode: 202, statusMessage: 'Accepted' });
      assert.equal(await completion, undefined);
      sinon.assert.calledWithExactly(info, 'Explore Response', 202, 'Accepted');
      sinon.assert.notCalled(warn);
    } finally {
      // If a regression launched an extra ping, release its payload too without
      // letting that unexpected instance send a real request during cleanup.
      for (const call of ping.getCalls()) {
        const instance = call.thisValue as ExploreService;
        if (instance.request === request) {
          sandbox.stub(instance, 'request').resolves({ statusCode: 202 });
        }
      }
      posts.resolve(5);
      response.resolve({ statusCode: 202 });
      await Promise.allSettled([initialization, ...ping.returnValues]);
    }
  });

  it('logs a request rejection while the detached ping fulfills', async function () {
    getSetting.withArgs('explore_ping').returns(true);
    const initialization = root.init({ logging });
    void initialization.catch(() => {});
    sinon.assert.calledOnce(ping);
    const service = ping.firstCall.thisValue as ExploreService;
    const send = sandbox.stub(service, 'request').rejects(new Error('Explore unavailable'));

    assert.equal(await initialization, undefined);
    assert.equal(await ping.firstCall.returnValue, undefined);

    sinon.assert.calledOnce(send);
    sinon.assert.calledOnceWithExactly(warn, 'Explore Error', 'Explore unavailable');
    assert.equal(info.calledWith('Explore Response'), false);
  });

  it('rejects init, without pinging, until boot has started the signing keys', async function () {
    getSetting.withArgs('explore_ping').returns(true);
    // A signing-keys root nothing has started yet
    delete require.cache[SIGNING_KEYS_PATH];

    await assert.rejects(root.init({ logging }), /Signing keys used before init\(\)/);

    sinon.assert.notCalled(ping);
    sinon.assert.notCalled(totalPosts);
  });

  it('rejects init with the original synchronous Posts construction error', async function () {
    const failure = new Error('Post model unavailable');
    const originalPost = Object.getOwnPropertyDescriptor(models, 'Post');
    assert.ok(originalPost);
    Object.defineProperty(models, 'Post', {
      configurable: true,
      get() {
        throw failure;
      },
    });

    try {
      await assert.rejects(root.init({ logging }), (error: unknown) => error === failure);

      sinon.assert.calledOnce(createPosts);
      sinon.assert.notCalled(ping);
      sinon.assert.notCalled(totalPosts);
      sinon.assert.notCalled(warn);
    } finally {
      Object.defineProperty(models, 'Post', originalPost);
    }
    assert.deepEqual(Object.getOwnPropertyDescriptor(models, 'Post'), originalPost);
  });

  it('resolves init while an unexpected payload error rejects its detached ping', async function () {
    getSetting.withArgs('explore_ping').returns(true);
    const failure = new Error('Site metadata unavailable');
    getSetting.withArgs('site_uuid').throws(failure);

    const initialization = root.init({ logging });
    // The root does not observe this promise. Attach immediately so the test
    // checks its rejection without leaking an unhandled rejection to the suite.
    const rejection = assert.rejects(
      ping.firstCall.returnValue,
      (error: unknown) => error === failure,
    );

    assert.equal(await initialization, undefined);
    await rejection;
    sinon.assert.calledOnce(ping);
    sinon.assert.notCalled(totalPosts);
    sinon.assert.notCalled(warn);
  });
});
