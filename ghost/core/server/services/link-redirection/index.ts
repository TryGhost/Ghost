import { IncorrectUsageError } from '@tryghost/errors';
import { defineService } from '#support/service';
import type { SiteDependencies } from '../../../site-dependencies';

// link-redirect-repository.js is CommonJS without declarations, so its instance type is
// opaque here; the consumers that borrow it are CommonJS too.
type LinkRedirectRepository = object;

let linkRedirectRepository: LinkRedirectRepository | undefined;

// Link tracking still reaches through for the repository to rebuild its post links.
// Transitional: exists until link tracking uses the service API.
// Delete when no caller borrows the repository through extras.
const extras = {
  linkRedirectRepository(): LinkRedirectRepository {
    if (linkRedirectRepository === undefined) {
      throw new IncorrectUsageError({
        message: 'Link redirection used before init(). Call init() from boot first.',
      });
    }
    return linkRedirectRepository;
  },
};

// Runs in the frontend services phase so the route mounts a ready handler and link tracking
// finds its repository. Models and the cache adapter are only available once boot reaches it.
export default defineService(
  'Link redirection',
  ({ adapterManager }: Pick<SiteDependencies, 'adapterManager'>) => {
    const config = require('../../../shared/config');
    const urlUtils = require('../../../shared/url-utils').default;
    const EventRegistry = require('../../lib/common/events');
    const DomainEvents = require('@tryghost/domain-events');
    const models = require('../../models');
    const LinkRedirectRepository = require('./link-redirect-repository');
    const LinkRedirectsService = require('./link-redirects-service');

    // Parse the site URL before the repository registers its cache listener, so an invalid URL
    // fails init() without leaving a listener behind for the retry.
    const baseURL = new URL(urlUtils.getSiteUrl());

    const repository: LinkRedirectRepository = new LinkRedirectRepository({
      LinkRedirect: models.Redirect,
      urlUtils,
      cacheAdapter: config.get('hostSettings:linkRedirectsPublicCache:enabled')
        ? adapterManager.getAdapter('cache:linkRedirectsPublic')
        : null,
      EventRegistry,
    });

    const service = new LinkRedirectsService({
      linkRedirectRepository: repository,
      DomainEvents,
      config: {
        baseURL,
      },
    });

    linkRedirectRepository = repository;
    return service;
  },
  extras,
);
