import sinon from 'sinon';
import http from 'node:http';
import { once } from 'node:events';

import assert from 'node:assert/strict';
import nock from 'nock';
import { createLoggingFake } from '../../../../utils/logging-utils';

// non-standard to use externalRequest here, but this is required for the overrides in the library, which we want to test for security reasons in combination with the package
// @ts-expect-error This module lacks type definitions.
import externalRequest from '../../../../../core/server/lib/request-external.js';

// @ts-expect-error This module lacks type definitions.
import MentionDiscoveryService from '../../../../../core/server/services/mentions/mention-discovery-service';

const configUtils = require('../../../../utils/config-utils');

describe('MentionDiscoveryService', function () {
  let logging: ReturnType<typeof createLoggingFake>;
  let service: any;

  beforeEach(function () {
    logging = createLoggingFake();
    service = new MentionDiscoveryService({ externalRequest, logging });
    nock.disableNetConnect();
  });

  afterEach(function () {
    sinon.restore();
    nock.cleanAll();
  });

  afterAll(function () {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  it('Returns null from a bad URL', async function () {
    const url = new URL('http://www.notarealsite.com/');
    nock(url.href).get('/').reply(404);
    const endpoint = await service.getEndpoint(url);

    assert.equal(endpoint, null);
  });

  it('Logs a warning, not an error, when the page cannot be fetched', async function () {
    const url = new URL('http://www.notarealsite.com/');
    nock(url.href).get('/').reply(404);

    await service.getEndpoint(url);

    sinon.assert.calledOnce(logging.warn);
    sinon.assert.notCalled(logging.error);
  });

  it('Follows redirects', async function () {
    const url = new URL('http://redirector.io/');
    const nextUrl = new URL('http://testpage.com/');

    nock(url.href)
      .intercept('/', 'HEAD')
      .reply(301, undefined, { location: nextUrl.href })
      .get('/')
      .reply(200, '<link rel="webmention" href="http://valid.site.org" />Very cool site', {
        'content-type': 'text/html',
      });

    const endpoint = await service.getEndpoint(url);

    assert(endpoint instanceof URL);
  });

  describe('Can parse headers', function () {
    it('Returns null for a valid non-html site', async function () {
      const url = new URL('http://www.veryrealsite.com');
      nock(url.href).get('/').reply(200, {}, { 'content-type': 'application/json' });
      const endpoint = await service.getEndpoint(url);

      assert.equal(endpoint, null);
    });

    it('Returns null for a site without a content type', async function () {
      const url = new URL('http://testpage.com/');
      nock(url.href).get('/').reply(200, 'Some content');
      const endpoint = await service.getEndpoint(url);

      assert.equal(endpoint, null);
      sinon.assert.notCalled(logging.warn);
    });

    it('Returns null when the endpoint in the Link header is not a valid URL', async function () {
      const url = new URL('http://testpage.com/');
      nock(url.href).get('/').reply(200, {}, { Link: '<http://[invalid>; rel="webmention"' });
      const endpoint = await service.getEndpoint(url);

      assert.equal(endpoint, null);
    });

    it('Returns an endpoint from a site with a webmentions Link in the header', async function () {
      const url = new URL('http://testpage.com/');
      nock(url.href)
        .get('/')
        .reply(200, {}, { Link: '<http://webmentions.endpoint.io>; rel="webmention"' });
      const endpoint = await service.getEndpoint(url);

      assert(endpoint instanceof URL);
      assert.equal(endpoint.href, 'http://webmentions.endpoint.io/');
    });

    it('Returns null with Links in the header that are not for webmentions', async function () {
      const url = new URL('http://testpage.com/');
      nock(url.href)
        .get('/')
        .reply(200, {}, { Link: '<http://not.your.endpoint>; rel="preconnect"' });
      const endpoint = await service.getEndpoint(url);

      assert.equal(endpoint, null);
    });

    it('Returns with multiple Links in the header, one of which is for webmentions', async function () {
      const url = new URL('http://testpage.com/');
      nock(url.href).get('/').reply(
        200,
        {},
        {
          Link: '<http://not.your.endpoint>; rel="preconnect",<http://webmentions.endpoint.io>; rel="webmention"',
        },
      );
      const endpoint = await service.getEndpoint(url);

      assert(endpoint instanceof URL);
      assert.equal(endpoint.href, 'http://webmentions.endpoint.io/');
    });

    it('Resolves a relative endpoint in the Link header against the page URL', async function () {
      const url = new URL('http://testpage.com/article/');
      nock(url.origin).get(url.pathname).reply(200, {}, { Link: '<webmention>; rel="webmention"' });
      const endpoint = await service.getEndpoint(url);

      assert(endpoint instanceof URL);
      assert.equal(endpoint.href, 'http://testpage.com/article/webmention');
    });
  });

  describe('Can parse html', function () {
    it('Returns endpoint for valid html site with <link rel="webmention"> tag in body', async function () {
      const url = new URL('http://testpage.com/');
      nock(url.href)
        .get('/')
        .reply(200, '<link rel="webmention" href="http://webmentions.endpoint.io" />', {
          'content-type': 'text/html',
        });
      const endpoint = await service.getEndpoint(url);

      assert(endpoint instanceof URL);
      assert.equal(endpoint.href, 'http://webmentions.endpoint.io/');
    });

    it('Returns endpoint for valid html site with <a rel="webmention"> tag in body', async function () {
      const url = new URL('http://testpage.com/');
      nock(url.href)
        .get('/')
        .reply(200, '<a rel="webmention" href="http://valid.site.org">webmention</a>', {
          'content-type': 'text/html',
        });
      const endpoint = await service.getEndpoint(url);

      assert(endpoint instanceof URL);
      assert.equal(endpoint.href, 'http://valid.site.org/');
    });

    it('Resolves a relative endpoint in the html against the page URL after redirects', async function () {
      const url = new URL('http://redirector.io/');
      const pageUrl = new URL('http://testpage.com/article/');
      nock(url.href).get('/').reply(301, undefined, { location: pageUrl.href });
      nock(pageUrl.origin)
        .get(pageUrl.pathname)
        .reply(200, '<link rel="webmention" href="webmention" />', {
          'content-type': 'text/html',
        });
      const endpoint = await service.getEndpoint(url);

      assert(endpoint instanceof URL);
      assert.equal(endpoint.href, 'http://testpage.com/article/webmention');
    });

    it('Returns first endpoint for valid html site with multiple <a> tags in body', async function () {
      const url = new URL('http://testpage.com/');
      const html = `
                    <a rel="bookmark" href="http://not.an.endpoint">kewl link 1</a>
                    <a rel="webmention" href="http://first.webmention.endpoint">kewl link 2</a>
                    <a rel="webmention" href="http://second.webmention.endpoint">kewl link 3</a>
                    <a rel="icon" href="http://not.an.endpoint">kewl link 4</a>
                `;
      nock(url.href).get('/').reply(200, html, { 'content-type': 'text/html' });
      const endpoint = await service.getEndpoint(url);

      assert(endpoint instanceof URL);
      assert.equal(endpoint.href, 'http://first.webmention.endpoint/');
    });

    it('Returns first endpoint for valid html site with multiple <link> tags in the header', async function () {
      const url = new URL('http://testpage.com/');
      const html = `
                    <link rel="bookmark" href="http://not.an.endpoint" />
                    <link rel="webmention" href="http://first.webmention.endpoint" />
                    <link rel="webmention" href="http://second.webmention.endpoint" />
                `;
      nock(url.href).get('/').reply(200, html, { 'content-type': 'text/html' });
      const endpoint = await service.getEndpoint(url);

      assert(endpoint instanceof URL);
      assert.equal(endpoint.href, 'http://first.webmention.endpoint/');
    });

    it('Ignores link without href', async function () {
      const url = new URL('http://testpage.com/');
      const html = `
                    <link rel="webmention" />
                `;
      nock(url.href).get('/').reply(200, html, { 'content-type': 'text/html' });
      const endpoint = await service.getEndpoint(url);

      assert.equal(endpoint, null);
    });

    it('Returns first endpoint for valid html site with multiple <link> and <a> tags', async function () {
      // note - link tags are in the header and should come first
      const url = new URL('http://testpage.com/');
      const html = `
                    <link rel="bookmark" href="http://not.an.endpoint" />
                    <link rel="webmention" href="http://first.link.endpoint" />
                    <link rel="webmention" href="http://second.link.endpoint" />
                    <a rel="bookmark" href="http://not.an.endpoint">kewl link 1</a>
                    <a rel="webmention" href="http://first.a.endpoint">kewl link 2</a>
                `;
      nock(url.href).get('/').reply(200, html, { 'content-type': 'text/html' });

      const endpoint = await service.getEndpoint(url);

      assert(endpoint instanceof URL);
      assert.equal(endpoint.href, 'http://first.link.endpoint/');
    });

    it('Returns null for a valid html site with no endpoint', async function () {
      const url = new URL('http://www.veryrealsite.com');
      nock(url.href).get('/').reply(200, {}, { 'content-type': 'text/html' });
      const endpoint = await service.getEndpoint(url);

      assert.equal(endpoint, null);
    });
  });

  describe('Large responses', function () {
    const MiB = 1024 * 1024;
    const endpointTag = '<link rel="webmention" href="http://webmentions.endpoint.io" />';
    let server: http.Server;
    let origin: string;
    // A real server rather than nock, which hands over the whole body at once:
    // this one writes only as fast as Ghost reads, so `served` shows when it stops.
    let served: number;
    let respond: (res: http.ServerResponse) => void;

    function sendHtml(res: http.ServerResponse, size: number) {
      const chunk = Buffer.alloc(64 * 1024, ' ');
      const write = () => {
        while (served < size && !res.destroyed) {
          served += chunk.length;
          if (!res.write(chunk)) {
            res.once('drain', write);
            return;
          }
        }
        res.end(endpointTag);
      };
      write();
    }

    beforeEach(async function () {
      configUtils.set('env', 'development');
      nock.enableNetConnect('127.0.0.1');
      served = 0;
      server = http.createServer((req, res) => respond(res));
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      assert(address && typeof address === 'object');
      origin = `http://127.0.0.1:${address.port}`;
    });

    afterEach(async function () {
      server.closeAllConnections();
      server.close();
      await configUtils.restore();
    });

    it('Stops reading a response that grows past 5 MB', async function () {
      respond = (res) => {
        res.writeHead(200, { 'content-type': 'text/html' });
        sendHtml(res, 64 * MiB);
      };

      const endpoint = await service.getEndpoint(new URL(`${origin}/`));

      assert.equal(endpoint, null);
      assert(served < 16 * MiB, `read ${served} bytes`);
      sinon.assert.notCalled(logging.warn);
    });

    it('Refuses a response that declares more than 5 MB before its body arrives', async function () {
      respond = (res) => {
        res.writeHead(200, {
          'content-type': 'text/html',
          'content-length': String(16 * 1024 * MiB),
        });
        // Headers only: the body never comes, so only the declared size can end this.
        res.flushHeaders();
      };

      const endpoint = await service.getEndpoint(new URL(`${origin}/installer.pkg`));

      assert.equal(endpoint, null);
      sinon.assert.calledOnceWithMatch(logging.info, 'larger than');
      sinon.assert.notCalled(logging.warn);
    });

    it('Reads a page just under 5 MB in full', async function () {
      respond = (res) => {
        res.writeHead(200, { 'content-type': 'text/html' });
        sendHtml(res, 4 * MiB);
      };

      const endpoint = await service.getEndpoint(new URL(`${origin}/`));

      assert(endpoint instanceof URL);
      assert.equal(endpoint.href, 'http://webmentions.endpoint.io/');
    });
  });
});
