const LinkClickRepository = require('./link-click-repository');
const PostLinkRepository = require('./post-link-repository');
const urlUtils = require('../../../shared/url-utils').default;

class LinkTrackingServiceWrapper {
  #initPromise;
  #automationsApi;

  constructor({ automationsApi = require('../automations/automations-api') } = {}) {
    this.#automationsApi = automationsApi;
  }

  /**
   * @param {Pick<import('../../../site-dependencies').SiteDependencies, 'eventBus'>} site
   */
  async init({ eventBus }) {
    if (this.service) {
      // Already done
      return;
    }

    if (!this.#initPromise) {
      this.#initPromise = this.#initialise(eventBus);
    }

    const initPromise = this.#initPromise;
    try {
      await initPromise;
    } catch (error) {
      if (this.#initPromise === initPromise) {
        this.#initPromise = undefined;
      }
      throw error;
    }
  }

  async #initialise(eventBus) {
    // Reading the root before boot has initialized it throws its readiness error
    const linkRedirection = require('../link-redirection').default;

    // Wire up all the dependencies
    const models = require('../../models');
    const DomainEvents = require('@tryghost/domain-events');

    const LinkClickTrackingService = require('./link-click-tracking-service');

    const postLinkRepository = new PostLinkRepository({
      LinkRedirect: models.Redirect,
      linkRedirectRepository: linkRedirection.extras.linkRedirectRepository(),
    });

    const linkClickRepository = new LinkClickRepository({
      MemberLinkClickEventModel: models.MemberClickEvent,
      Member: models.Member,
      eventBus,
    });

    const service = new LinkClickTrackingService({
      linkRedirectService: linkRedirection.service,
      linkClickRepository,
      postLinkRepository,
      DomainEvents,
      urlUtils,
      automationsApi: this.#automationsApi,
      runInTransaction: (callback) => models.Base.transaction(callback),
    });

    await service.init();

    // Expose the service only after it has finished initialising
    this.linkClickRepository = linkClickRepository;
    this.service = service;
  }
}

module.exports = new LinkTrackingServiceWrapper();
// Exposed for testing purposes only
module.exports.LinkTrackingServiceWrapper = LinkTrackingServiceWrapper;
