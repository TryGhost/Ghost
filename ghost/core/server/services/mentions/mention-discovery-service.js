// Discovery reads a whole response, so a link to a large file (an installer, a
// video) would otherwise be downloaded into memory in full. Pages that announce
// a webmention endpoint are far smaller than this.
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

module.exports = class MentionDiscoveryService {
  #externalRequest;
  #logging;

  /**
   * @param {object} deps
   * @param {import('got')} deps.externalRequest
   * @param {import('@tryghost/logging').GhostLogger} deps.logging
   */
  constructor({ externalRequest, logging }) {
    this.#externalRequest = externalRequest;
    this.#logging = logging;
  }

  /**
   * Fetches the given URL to identify the webmention endpoint
   * @param {URL} url
   * @returns {Promise<URL|null>}
   */
  async getEndpoint(url) {
    const abort = new AbortController();
    let tooLarge = false;
    try {
      const request = this.#externalRequest(url.href, {
        throwHttpErrors: true,
        followRedirect: true,
        maxRedirects: 10,
        timeout: {
          request: 15000,
        },
        retry: {
          // Only retry on network issues, or specific HTTP status codes
          limit: 3,
        },
        signal: abort.signal,
      });
      // `total` is the declared Content-Length, so a large file is refused before
      // its body arrives; `transferred` covers responses that declare none.
      request.on('downloadProgress', ({ transferred, total }) => {
        if (transferred > MAX_RESPONSE_BYTES || (total ?? 0) > MAX_RESPONSE_BYTES) {
          tooLarge = true;
          abort.abort();
        }
      });
      const response = await request;
      return await this.getEndpointFromResponse(response);
    } catch (error) {
      if (tooLarge) {
        this.#logging.info(
          `Skipped webmention discovery for ${url.href}: the response is larger than ${MAX_RESPONSE_BYTES} bytes`,
        );
        return null;
      }
      this.#logging.warn(`Error fetching ${url.href} to discover webmention endpoint`, error);
      return null;
    }
  }

  /**
   * @private
   * Parses the given response for the first webmention endpoint
   * @param {Object} response
   * @returns {Promise<URL|null>}
   */
  async getEndpointFromResponse(response) {
    let href;
    let endpoint;
    // Link: <uri-reference>; param1=value1; param2="value2"
    // https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Link
    const linkHeader = response.headers.link;
    if (linkHeader && linkHeader.includes('rel="webmention"')) {
      linkHeader.split(',').forEach((p) => {
        if (p.includes('rel="webmention"')) {
          href = p.substring(p.indexOf('<') + 1, p.indexOf('>'));
          endpoint = new URL(href, response.url);
          return;
        }
      });
    }
    if (endpoint) {
      return endpoint;
    }

    // must be html to find links/tags
    if (!response.headers['content-type']?.includes('text/html')) {
      return null;
    }

    const cheerio = require('cheerio/slim');
    const $ = cheerio.load(response.body);

    // must be first <link> OR <a> element with rel=webmention
    href = $('a[rel="webmention"],link[rel="webmention"]').first().attr('href');

    endpoint = href ? new URL(href, response.url) : null;
    return endpoint;
  }
};
