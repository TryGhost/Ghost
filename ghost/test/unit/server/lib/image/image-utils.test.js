const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const nock = require('nock');
const sinon = require('sinon');
const logging = require('@tryghost/logging');
const config = require('../../../../../core/shared/config');
const externalRequest = require('../../../../../core/server/lib/request-external');
const ImageUtils = require('../../../../../core/server/lib/image/image-utils');

describe('cached image dimensions', function () {
  const favicon = 'https://example.com/blog/favicon.ico';
  let images;
  let cacheStore;

  beforeEach(function () {
    cacheStore = new Map();
    images = new ImageUtils({
      config,
      settingsCache: { get: () => null },
      urlUtils: { urlFor: () => favicon },
      storageUtils: { isLocalImage: () => false },
      validator: { isURL: () => true },
      cacheStore,
    });
  });

  afterEach(function () {
    sinon.restore();
    nock.cleanAll();
  });

  it('reads the default favicon locally and caches its dimensions under the public URL', async function () {
    const stream = sinon.spy(externalRequest, 'stream');
    const result = await images.cachedImageSizeFromUrl.getCachedImageSizeFromUrl(favicon);

    sinon.assert.notCalled(stream);
    assert.deepEqual(result, { url: favicon, width: 48, height: 48 });
    assert.deepEqual(cacheStore.get(favicon), result);
  });

  for (const path of ['/blog/favicon.ico', '/image.cur']) {
    it(`remembers a remote 404 for ${path}`, async function () {
      const url = `https://images.example.com${path}`;
      const request = nock('https://images.example.com').get(path).reply(404);

      assert.equal(await images.cachedImageSizeFromUrl.getCachedImageSizeFromUrl(url), null);
      request.done();
      assert.deepEqual(cacheStore.get(url), { url, notFound: true });
    });
  }

  it('retries a temporary failure instead of caching it as a missing image', async function () {
    sinon.stub(logging, 'error');
    const url = 'https://images.example.com/photo.jpg';
    const request = nock('https://images.example.com').get('/photo.jpg').twice().reply(503);

    assert.equal(await images.cachedImageSizeFromUrl.getCachedImageSizeFromUrl(url), null);
    assert.equal(await images.cachedImageSizeFromUrl.getCachedImageSizeFromUrl(url), null);
    request.done();
    assert.equal(cacheStore.has(url), false);
  });
});

describe('image-utils probe wrapper', function () {
  let stream;
  let externalRequestStub;
  let externalRequestStubGet;
  let probeImageSizeStub;
  let probe;

  beforeEach(function () {
    stream = new PassThrough();
    sinon.spy(stream, 'destroy');
    externalRequestStub = sinon.stub(externalRequest, 'stream').returns(stream);
    externalRequestStubGet = sinon.stub(externalRequest, 'get').returns(stream);
    probeImageSizeStub = sinon.stub().resolves({ width: 10, height: 20 });
    probe = (url, options) =>
      ImageUtils.probe(url, options, { probeImageSize: probeImageSizeStub });
  });

  afterEach(function () {
    sinon.restore();
  });

  it('routes the request through externalRequest.stream (SSRF-protected got instance)', async function () {
    await probe('https://example.com/cat.jpg', {});

    sinon.assert.calledOnce(externalRequestStub);
    const [calledUrl] = externalRequestStub.firstCall.args;
    assert.equal(calledUrl, 'https://example.com/cat.jpg');
  });

  it('routes the request through externalRequest.get (SSRF-protected got instance)', async function () {
    await ImageUtils.fetchExternal('https://example.com/cat.cur', {});

    sinon.assert.calledOnce(externalRequestStubGet);
    const [calledUrl] = externalRequestStubGet.firstCall.args;
    assert.equal(calledUrl, 'https://example.com/cat.cur');
  });

  it('forwards headers and maps response_timeout → timeout.request', async function () {
    await probe('https://example.com/cat.jpg', {
      headers: { 'User-Agent': 'Mozilla/5.0 Safari/537.36' },
      response_timeout: 1234,
    });

    const [, opts] = externalRequestStub.firstCall.args;
    assert.deepEqual(opts.headers, { 'User-Agent': 'Mozilla/5.0 Safari/537.36' });
    assert.equal(opts.timeout.request, 1234);
    assert.equal(opts.retry.limit, 0);
  });

  it('defaults timeout.request to 10000ms when response_timeout is omitted', async function () {
    await probe('https://example.com/cat.jpg', {});

    const [, opts] = externalRequestStub.firstCall.args;
    assert.equal(opts.timeout.request, 10000);
  });

  it('passes the got stream to probe-image-size', async function () {
    await probe('https://example.com/cat.jpg', {});

    sinon.assert.calledOnceWithExactly(probeImageSizeStub, stream);
  });

  it('exposes the underlying stream on the returned promise so callers can destroy it on abort', async function () {
    const result = probe('https://example.com/cat.jpg', {});
    assert.equal(result.stream, stream);
    assert.equal(typeof result.stream.destroy, 'function');

    result.stream.destroy();
    sinon.assert.calledOnce(stream.destroy);

    await result;
  });

  it('resolves with the dimensions returned by probe-image-size', async function () {
    const result = await probe('https://example.com/cat.jpg', {});

    assert.deepEqual(result, { width: 10, height: 20 });
  });
});
