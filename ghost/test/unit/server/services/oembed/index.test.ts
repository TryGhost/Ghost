import assert from 'node:assert/strict';
import path from 'node:path';
import { IncorrectUsageError } from '@tryghost/errors';
import nock from 'nock';
import sinon from 'sinon';
import { createLoggingFake } from '../../../../utils/logging-utils';

// Use the same classes and dependency objects as the root.
const OEmbedService = require('../../../../../core/server/services/oembed/oembed-service');
const NFTOEmbedProvider = require('../../../../../core/server/services/oembed/nft-oembed-provider');
const TwitterOEmbedProvider = require('../../../../../core/server/services/oembed/twitter-oembed-provider');
const WebmentionMetadata = require('../../../../../core/server/services/mentions/webmention-metadata');
const {
  RecommendationMetadataService,
}: typeof import('../../../../../core/server/services/recommendations/service/recommendation-metadata-service') = require('../../../../../core/server/services/recommendations/service/recommendation-metadata-service');
const config = require('../../../../../core/shared/config');
const externalRequest = require('../../../../../core/server/lib/request-external');
const { mockManager } = require('../../../../utils/e2e-framework');

const rootDirectory = path.resolve(__dirname, '../../../../../core/server/services/oembed');
const rootPath = require.resolve(rootDirectory);

const OPENSEA_URL =
  'https://opensea.io/assets/ethereum/0xb47e3cd837ddf8e4c57f05d70ab865de6e193bbb/9998';
const TWEET_URL = 'https://twitter.com/Ghost/status/1630581157568839683';

describe('oEmbed service root', function () {
  const sandbox = sinon.createSandbox();

  afterEach(function () {
    sandbox.restore();
    mockManager.restore();
  });

  describe('composition', function () {
    let savedModule: NodeJS.Module | undefined;
    let getAdapter: sinon.SinonStub;
    let logging: ReturnType<typeof createLoggingFake>;
    let site: {
      adapterManager: { getAdapter: sinon.SinonStub };
      logging: ReturnType<typeof createLoggingFake>;
    };
    let getConfig: sinon.SinonStub;
    let imageStore: { getSanitizedFileName: sinon.SinonStub; saveRaw: sinon.SinonStub };

    function loadRoot() {
      return require(rootDirectory).default;
    }

    async function initRoot() {
      const root = loadRoot();
      await root.init(site);
      return root.service;
    }

    beforeEach(function () {
      // The unit project shares one module registry. Each test loads a fresh
      // root and restores the original for the consumers that captured it.
      savedModule = require.cache[rootPath];
      delete require.cache[rootPath];
      imageStore = {
        getSanitizedFileName: sandbox.stub().returns('icon'),
        saveRaw: sandbox.stub().resolves('https://storage.example/icon/icon.png'),
      };
      getAdapter = sandbox.stub();
      getAdapter.withArgs('storage:images').returns(imageStore);
      logging = createLoggingFake();
      site = { adapterManager: { getAdapter }, logging };
      getConfig = sandbox.stub(config, 'get').callThrough();
      getConfig.withArgs('opensea').returns({ privateReadOnlyApiKey: 'opensea-key' });
      getConfig.withArgs('twitter').returns({ privateReadOnlyToken: 'twitter-token' });
    });

    afterEach(function () {
      delete require.cache[rootPath];
      if (savedModule) {
        require.cache[rootPath] = savedModule;
      }
    });

    it('composes one OEmbedService during init from the shared config, request client and images adapter', async function () {
      const initializer = loadRoot();
      // Loading the root fetches no adapter and reads no config.
      sinon.assert.notCalled(getAdapter);
      sinon.assert.notCalled(getConfig);

      await initializer.init(site);
      const root = initializer.service;

      // Composition happens while the root initializes, before any operation runs.
      sinon.assert.calledOnceWithExactly(getAdapter, 'storage:images');
      assert.ok(root instanceof OEmbedService);
      assert.equal(root.config, config);
      assert.equal(root.externalRequest, externalRequest);
      assert.equal(root.imageStore, imageStore);
      assert.equal(root.logging, logging);
    });

    it('registers exactly the NFT provider and then the Twitter provider', async function () {
      const root = await initRoot();

      assert.equal(root.customProviders.length, 2);
      assert.ok(root.customProviders[0] instanceof NFTOEmbedProvider);
      assert.ok(root.customProviders[1] instanceof TwitterOEmbedProvider);
    });

    it('returns the same instance from repeated inits without composing again', async function () {
      const root = await initRoot();

      await loadRoot().init(site);
      assert.equal(loadRoot().service, root);
      sinon.assert.calledOnce(getAdapter);
      assert.equal(root.customProviders.length, 2);
    });

    it('copies provider credentials at init rather than reading config per request', async function () {
      const root = await initRoot();
      getConfig.withArgs('opensea').returns({ privateReadOnlyApiKey: 'rotated-opensea-key' });
      getConfig.withArgs('twitter').returns({ privateReadOnlyToken: 'rotated-twitter-token' });
      mockManager.disableNetwork();
      nock('https://publish.twitter.com')
        .get('/oembed')
        .query(true)
        .reply(200, { type: 'rich', version: '1.0', html: '<blockquote>Tweet</blockquote>' });
      const api = nock('https://api.twitter.com', {
        reqheaders: { authorization: 'Bearer twitter-token' },
      })
        .get('/2/tweets/1630581157568839683')
        .query(true)
        .reply(200, { data: { id: '1630581157568839683' }, includes: { users: [] } });

      const embed = await root.fetchOembedDataFromUrl(TWEET_URL);

      assert.equal(api.isDone(), true);
      assert.equal(embed.type, 'twitter');
      assert.deepEqual(embed.tweet_data, { id: '1630581157568839683', includes: { users: [] } });
      assert.deepEqual(root.customProviders[0].dependencies.config, { apiKey: 'opensea-key' });
    });

    it('stores bookmark images through the images adapter captured at init', async function () {
      const root = await initRoot();
      const laterStore = { saveRaw: sandbox.stub() };
      getAdapter.withArgs('storage:images').returns(laterStore);
      // 1x1 PNG
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      );
      sandbox.stub(root, 'fetchImageBuffer').resolves(png);

      const stored = await root.processImageFromUrl('https://source.example/icon.png', 'icon');

      assert.equal(stored, 'https://storage.example/icon/icon.png');
      sinon.assert.calledOnce(imageStore.saveRaw);
      assert.match(imageStore.saveRaw.firstCall.args[1], /^icon\/icon-[0-9a-f-]{36}\.png$/);
      sinon.assert.notCalled(laterStore.saveRaw);
    });

    it('converts SVG images to PNG before storing them through the captured images adapter', async function () {
      const root = await initRoot();
      const svg = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>',
      );
      sandbox.stub(root, 'fetchImageBuffer').resolves(svg);

      await root.processImageFromUrl('https://source.example/icon.svg', 'icon');

      sinon.assert.calledOnce(imageStore.saveRaw);
      const [stored, targetPath] = imageStore.saveRaw.firstCall.args;
      assert.deepEqual([...stored.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
      assert.match(targetPath, /^icon\/icon-[0-9a-f-]{36}\.png$/);
    });

    it('reads the upload extension allowlist on each image operation', async function () {
      const root = await initRoot();
      // 1x1 PNG
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      );
      sandbox.stub(root, 'fetchImageBuffer').resolves(png);
      getConfig.withArgs('uploads').returns({ images: { extensions: ['.png'] } });

      await root.processImageFromUrl('https://source.example/icon.png', 'icon');
      getConfig.withArgs('uploads').returns({ images: { extensions: ['.jpg'] } });

      await assert.rejects(root.processImageFromUrl('https://source.example/icon.png', 'icon'), {
        name: 'ValidationError',
        message: 'Image is not a supported file type.',
      });
      sinon.assert.calledOnce(imageStore.saveRaw);
    });

    it('logs a failed Twitter API request through the application logger and keeps the base embed', async function () {
      const root = await initRoot();
      const error = logging.error;
      mockManager.disableNetwork();
      const embed = { type: 'rich', version: '1.0', html: '<blockquote>Tweet</blockquote>' };
      nock('https://publish.twitter.com').get('/oembed').query(true).reply(200, embed);
      nock('https://api.twitter.com')
        .get('/2/tweets/1630581157568839683')
        .query(true)
        .reply(403, { detail: 'Forbidden' });

      const result = await root.fetchOembedDataFromUrl(TWEET_URL);

      assert.deepEqual(result, { ...embed, type: 'twitter' });
      sinon.assert.calledOnce(error);
      const logged = error.firstCall.args[0] as {
        response: { statusCode: number };
        context: unknown;
      };
      assert.equal(logged.response.statusCode, 403);
      assert.deepEqual(logged.context, { detail: 'Forbidden' });
    });

    it('lets the Admin endpoint load before init and read the ready instance per request', async function () {
      // Load the endpoint afresh too, so it binds this test's uninitialized root
      // whichever file loaded it first.
      const endpointPath = require.resolve('../../../../../core/server/api/endpoints/oembed');
      const savedEndpoint = require.cache[endpointPath];
      delete require.cache[endpointPath];
      try {
        const loadEndpoint = () => require(endpointPath);
        // The fresh load happens here; the second call returns the cached module.
        assert.doesNotThrow(loadEndpoint);
        const endpoint = loadEndpoint();
        const root = loadRoot();
        assert.throws(() => root.service, IncorrectUsageError);

        await root.init(site);
        const embed = { version: '1.0', type: 'video' };
        const fetch = sandbox.stub(root.service, 'fetchOembedDataFromUrl').resolves(embed);

        const result = await endpoint.read.query({
          data: { url: 'https://source.example/', type: 'embed' },
        });

        assert.equal(result, embed);
        sinon.assert.calledOnceWithExactly(fetch, 'https://source.example/', 'embed');
        sinon.assert.calledOn(fetch, root.service);
      } finally {
        delete require.cache[endpointPath];
        if (savedEndpoint) {
          require.cache[endpointPath] = savedEndpoint;
        }
      }
    });

    it('rejects init when a provider config subtree is missing, and a later init composes afresh', async function () {
      getConfig.withArgs('opensea').returns(undefined);

      await assert.rejects(loadRoot().init(site), TypeError);
      assert.throws(() => loadRoot().service, IncorrectUsageError);

      getConfig.withArgs('opensea').returns({ privateReadOnlyApiKey: 'opensea-key' });
      const root = await initRoot();

      sinon.assert.calledTwice(getAdapter);
      assert.ok(root instanceof OEmbedService);
      assert.equal(root.customProviders.length, 2);
    });

    it('rejects init with the adapter error and leaves no service', async function () {
      const failure = new Error('Storage adapter unavailable');
      getAdapter.withArgs('storage:images').throws(failure);

      await assert.rejects(loadRoot().init(site), (error: unknown) => error === failure);
      assert.throws(() => loadRoot().service, IncorrectUsageError);
    });
  });

  describe('receivers and consumers', function () {
    // Consumers captured the shared root when they were imported, so these
    // tests use its instance rather than a fresh one.
    const oembedRoot = require(rootDirectory).default;
    let root: any;
    let logging: ReturnType<typeof createLoggingFake>;

    beforeAll(async function () {
      await oembedRoot.init({
        logging: createLoggingFake(),
        adapterManager: require('../../../../../bootstrap/adapters').provideAdapterManager(),
      });
      root = oembedRoot.service;
    });

    it('needs its instance as the receiver for operations', async function () {
      const { fetchPageHtml, fetchOembedDataFromUrl } = root;

      await assert.rejects(fetchPageHtml('https://source.example/'), TypeError);
      await assert.rejects(fetchOembedDataFromUrl('https://source.example/'), TypeError);
    });

    it('serves the Admin endpoint by calling the shared instance', async function () {
      // Required here, after the shared root is ready, so an endpoint that reads the root
      // as it loads fails the load-before-init test rather than the whole file.
      const oembedEndpoint = require('../../../../../core/server/api/endpoints/oembed');
      const embed = { version: '1.0', type: 'video' };
      const fetch = sandbox.stub(root, 'fetchOembedDataFromUrl').resolves(embed);

      const result = await oembedEndpoint.read.query({
        data: { url: 'https://source.example/', type: 'embed' },
      });

      assert.equal(result, embed);
      sinon.assert.calledOnceWithExactly(fetch, 'https://source.example/', 'embed');
      sinon.assert.calledOn(fetch, root);
    });

    it('serves mention metadata and recommendation fallback by calling the shared instance', async function () {
      const fetch = sandbox.stub(root, 'fetchOembedDataFromUrl').resolves({
        metadata: { title: 'Title', description: null, publisher: null, author: null },
      });
      const recommendations = new RecommendationMetadataService({
        oembedService: root,
        externalRequest: { get: sandbox.stub().resolves({ statusCode: 404, body: '' }) },
      });

      await new WebmentionMetadata({ oembedService: root }).fetch(
        new URL('https://source.example/'),
      );
      await recommendations.fetch(new URL('https://source.example/'));

      sinon.assert.calledTwice(fetch);
      sinon.assert.alwaysCalledOn(fetch, root);
    });

    describe('custom providers', function () {
      const cases = [
        { provider: 0, name: 'NFT', url: OPENSEA_URL },
        { provider: 1, name: 'Twitter', url: TWEET_URL },
      ];

      for (const { provider, name, url } of cases) {
        for (const type of ['mention', 'bookmark', 'embed', undefined]) {
          it(`returns the ${name} provider result for ${type ?? 'untyped'} requests without page or image dispatch`, async function () {
            const embed = { version: '1.0', type: name.toLowerCase(), title: name };
            const getOEmbedData = sandbox
              .stub(root.customProviders[provider], 'getOEmbedData')
              .resolves(embed);
            const request = sandbox.stub(root, 'externalRequest');
            const processImage = sandbox.spy(root, 'processImageFromUrl');

            const result = await root.fetchOembedDataFromUrl(url, type);

            assert.equal(result, embed);
            sinon.assert.calledOnce(getOEmbedData);
            assert.equal(getOEmbedData.firstCall.args[0].href, url);
            assert.equal(getOEmbedData.firstCall.args[1], request);
            sinon.assert.notCalled(request);
            sinon.assert.notCalled(processImage);
          });
        }
      }

      it('passes a custom provider result without metadata to mention metadata, which cannot read it', async function () {
        // Custom providers bypass mention dispatch, so their results carry no
        // metadata or body. WebmentionMetadata dereferences metadata unguarded.
        // This pins current behaviour, not a desired contract.
        sandbox
          .stub(root.customProviders[1], 'getOEmbedData')
          .resolves({ version: '1.0', type: 'twitter', html: '<blockquote>Tweet</blockquote>' });

        await assert.rejects(
          new WebmentionMetadata({ oembedService: root }).fetch(new URL(TWEET_URL)),
          TypeError,
        );
      });

      it('falls back to empty recommendation metadata for a custom provider result', async function () {
        sandbox.stub(root.customProviders[0], 'getOEmbedData').resolves({
          version: '1.0',
          type: 'nft',
          title: 'NFT',
          image_url: 'https://x.example/a.png',
        });
        const recommendations = new RecommendationMetadataService({
          oembedService: root,
          externalRequest: { get: sandbox.stub().resolves({ statusCode: 404, body: '' }) },
        });

        const metadata = await recommendations.fetch(new URL(OPENSEA_URL));

        assert.deepEqual(metadata, {
          title: null,
          excerpt: null,
          featuredImage: null,
          favicon: null,
          oneClickSubscribe: false,
        });
      });
    });

    describe('mention pages', function () {
      beforeEach(function () {
        mockManager.disableNetwork();
        // The shared instance keeps the logger of whichever file initialized it first, so
        // each test observes its own.
        logging = sandbox.replace(root, 'logging', createLoggingFake());
      });

      it('returns empty metadata with the body and content type for a JSON page', async function () {
        const body = JSON.stringify({ items: [] });
        nock('https://source.example')
          .get('/feed.json')
          .reply(200, body, { 'content-type': 'application/json' });

        const result = await root.fetchOembedDataFromUrl(
          'https://source.example/feed.json',
          'mention',
        );

        assert.deepEqual(result, {
          version: '1.0',
          type: 'bookmark',
          url: 'https://source.example/feed.json',
          metadata: {
            title: null,
            description: null,
            publisher: null,
            author: null,
            thumbnail: null,
            icon: null,
          },
          contentType: 'application/json',
          body,
        });
      });

      it('maps a JSON page to empty mention metadata with its body', async function () {
        const body = JSON.stringify({ items: [] });
        nock('https://source.example')
          .get('/feed.json')
          .reply(200, body, { 'content-type': 'application/json' });

        const result = await new WebmentionMetadata({ oembedService: root }).fetch(
          new URL('https://source.example/feed.json'),
        );

        assert.deepEqual(result, {
          siteTitle: null,
          title: null,
          excerpt: null,
          author: null,
          image: null,
          favicon: null,
          body,
          contentType: 'application/json',
        });
      });

      it('rejects a page without a content type as an unknown provider and logs the cause', async function () {
        nock('https://source.example').get('/raw').reply(200, Buffer.from('<p>Raw</p>'));

        await assert.rejects(root.fetchOembedDataFromUrl('https://source.example/raw', 'mention'), {
          name: 'ValidationError',
          message: 'No provider found for supplied URL.',
          context: 'https://source.example/raw',
        });
        sinon.assert.calledOnce(logging.error);
        const logged = logging.error.firstCall.args[0] as Error;
        assert.equal(logged.message, 'Encountered error when fetching oembed');
        // The wrapped cause is the missing header's contentType.includes call.
        assert.match(logged.stack ?? '', /^TypeError: .*reading 'includes'/);
      });

      it('rejects a plain-text page for insufficient metadata', async function () {
        nock('https://source.example')
          .get('/notes.txt')
          .reply(200, 'Plain notes', { 'content-type': 'text/plain' });

        await assert.rejects(
          root.fetchOembedDataFromUrl('https://source.example/notes.txt', 'mention'),
          {
            name: 'ValidationError',
            message: 'URL contains insufficient metadata.',
            context: 'https://source.example/notes.txt',
          },
        );
      });
    });
  });
});
