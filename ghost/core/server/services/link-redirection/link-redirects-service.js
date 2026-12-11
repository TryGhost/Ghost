const crypto = require('crypto');
const RedirectEvent = require('./redirect-event');
const { LinkRedirect } = require('./link-redirect');

/**
 * @typedef {object} ILinkRedirectRepository
 * @prop {(url: URL) => Promise<LinkRedirect|undefined>} getByURL
 * @prop {(automationActionRevisionId: string, url: URL) => Promise<LinkRedirect|undefined>} getByAutomationActionRevisionAndURL
 * @prop {({filter: string}) => Promise<LinkRedirect[]>} getAll
 * @prop {({filter: import('../../lib/filters').Condition}) => Promise<String[]>} getFilteredIds
 * @prop {(linkRedirect: LinkRedirect) => Promise<void>} save
 * @prop {(model: object) => LinkRedirect} fromModel
 */

// Placeholder pattern for member UUID in redirect destinations
// %%{uuid}%% is substituted with the actual UUID at redirect time
const MEMBER_UUID_PLACEHOLDER = '%%{uuid}%%';

// UUID pattern (8-4-4-4-12 hex format) for validating member UUIDs
//   Ghost uses UUID v4; this regex is not that strict
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isUniqueConstraintError = (err) =>
  err?.code === 'ER_DUP_ENTRY' || err?.code?.startsWith?.('SQLITE_CONSTRAINT');

class LinkRedirectsService {
  /** @type ILinkRedirectRepository */
  #linkRedirectRepository;
  /** @type {{dispatch: (event: object) => void}} */
  #DomainEvents;
  /** @type URL */
  #baseURL;

  /** @type String */
  #redirectURLPrefix = 'r/';

  /**
   * @param {object} deps
   * @param {ILinkRedirectRepository} deps.linkRedirectRepository
   * @param {{dispatch: (event: object) => void}} deps.DomainEvents
   * @param {object} deps.config
   * @param {URL} deps.config.baseURL
   */
  constructor(deps) {
    this.#linkRedirectRepository = deps.linkRedirectRepository;
    this.#DomainEvents = deps.DomainEvents;
    if (!deps.config.baseURL.pathname.endsWith('/')) {
      this.#baseURL = new URL(deps.config.baseURL);
      this.#baseURL.pathname += '/';
    } else {
      this.#baseURL = deps.config.baseURL;
    }
    this.handleRequest = this.handleRequest.bind(this);
  }

  /**
   * Get a unique URL with slug for creating unique redirects
   *
   * @returns {Promise<URL>}
   */
  async getSlugUrl() {
    let url;
    while (!url || (await this.#linkRedirectRepository.getByURL(url))) {
      const slug = crypto.randomBytes(4).toString('hex');
      url = new URL(`${this.#redirectURLPrefix}${slug}`, this.#baseURL);
    }
    return url;
  }

  /**
   * @param {Object} options
   *
   * @returns {Promise<String[]>}
   */
  async getFilteredIds(options) {
    return await this.#linkRedirectRepository.getFilteredIds(options);
  }

  /**
   * Converts a redirect row into a LinkRedirect
   * @param {object} model - Bookshelf Redirect model instance
   * @returns {LinkRedirect}
   */
  fromModel(model) {
    return this.#linkRedirectRepository.fromModel(model);
  }

  /**
   * @param {URL} from
   * @param {URL} to
   * @param {string} [automationActionRevisionId]
   *
   * @returns {Promise<LinkRedirect>}
   */
  async addRedirect(from, to, automationActionRevisionId) {
    const link = new LinkRedirect({
      from,
      to,
      automationActionRevisionId,
    });

    await this.#linkRedirectRepository.save(link);

    return link;
  }

  /**
   * Get the shared redirect for a destination within an automation action revision,
   * creating it on first use. A concurrent winning insert is returned after a
   * duplicate-key failure.
   * @param {string} automationActionRevisionId
   * @param {Readonly<URL>} to
   * @returns {Promise<LinkRedirect>}
   */
  async getOrAddAutomationRedirect(automationActionRevisionId, to) {
    const existing = await this.#linkRedirectRepository.getByAutomationActionRevisionAndURL(
      automationActionRevisionId,
      to,
    );
    if (existing) {
      return existing;
    }

    const from = await this.getSlugUrl();
    try {
      return await this.addRedirect(from, to, automationActionRevisionId);
    } catch (err) {
      if (!isUniqueConstraintError(err)) {
        throw err;
      }

      const winner = await this.#linkRedirectRepository.getByAutomationActionRevisionAndURL(
        automationActionRevisionId,
        to,
      );
      if (winner) {
        return winner;
      }

      throw err;
    }
  }

  /**
   * Returns the relative path prefix without subdirectory (e.g., /r/)
   * Used for Express route matching where subdirectory is already stripped
   * @return {string}
   **/
  relativeRedirectPrefix() {
    return '/' + this.#redirectURLPrefix;
  }

  /**
   * @param {import('express').Request} req
   * @param {import('express').Response} res
   * @param {import('express').NextFunction} next
   *
   * @returns {Promise<void>}
   */
  async handleRequest(req, res, next) {
    try {
      const url = new URL(req.originalUrl, this.#baseURL);
      const link = await this.#linkRedirectRepository.getByURL(url);

      if (!link) {
        return next();
      }

      // Browsers click with GET; HEAD comes from email link checkers, so don't count it
      if (req.method !== 'HEAD') {
        const event = RedirectEvent.create({
          url,
          link,
        });

        this.#DomainEvents.dispatch(event);
      }

      // Substitute %%{uuid}%% placeholder if present in the destination URL
      // This allows tracked links to include dynamic member UUIDs (e.g., for Transistor embeds)
      // The URL may be stored in different encoded forms depending on placeholder position:
      //   - Query string: %%{uuid}%% is preserved as-is
      //   - Path: {/} are encoded to %7B/%7D, producing %%%7Buuid%7D%%
      //   - Double-encoded: %25%25%7Buuid%7D%25%25
      // We try decodeURIComponent first (handles double-encoded), then normalize
      // URL-encoded braces to recover the placeholder from path-encoded forms
      let redirectUrl = link.to.href;
      let decodedUrl;
      try {
        decodedUrl = decodeURIComponent(redirectUrl);
      } catch (e) {
        // decodeURIComponent fails on malformed sequences (e.g. %%%7Buuid%7D%%)
        // Normalize URL-encoded braces so we can still detect the placeholder
        decodedUrl = redirectUrl.replace(/%7B/gi, '{').replace(/%7D/gi, '}');
      }
      const hasMemberUuidPlaceholder = decodedUrl.includes(MEMBER_UUID_PLACEHOLDER);
      if (hasMemberUuidPlaceholder) {
        const memberUuid = url.searchParams.get('m');
        if (memberUuid && UUID_REGEX.test(memberUuid)) {
          redirectUrl = decodedUrl.replaceAll(MEMBER_UUID_PLACEHOLDER, memberUuid);
        } else {
          // Remove placeholder if no valid UUID (includes unsubstituted Mailgun variables)
          redirectUrl = decodedUrl.replaceAll(MEMBER_UUID_PLACEHOLDER, '');
        }
      }

      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      return res.redirect(redirectUrl);
    } catch (e) {
      return next(e);
    }
  }
}

module.exports = LinkRedirectsService;
