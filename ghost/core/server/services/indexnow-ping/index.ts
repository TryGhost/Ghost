import { defineService } from '#support/service';
import type { SiteDependencies } from '../../../site-dependencies';
import { IndexNowPingService } from './indexnow-ping-service';

export default defineService('IndexNow', {
  create: ({ logging }: Pick<SiteDependencies, 'logging'>) =>
    new IndexNowPingService({
      settingsCache: require('../../../shared/settings-cache'),
      config: require('../../../shared/config'),
      urlService: require('../url'),
      urlUtils: require('../../../shared/url-utils').default,
      request: require('@tryghost/request'),
      logging,
      events: require('../../lib/common/events'),
    }),
  start: (service) => service.subscribeEvents(),
  // Also removes the listeners of a partial subscription when start fails.
  stop: (service) => service.unsubscribeEvents(),
});
