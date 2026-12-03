import { defineService } from '../../../support/define-service';
import { HostEventsService } from './host-events-service';

export default defineService('Host Events', {
  create: () =>
    new HostEventsService({
      config: require('../../../shared/config'),
      settingsCache: require('../../../shared/settings-cache'),
      logging: require('@tryghost/logging'),
      request: require('@tryghost/request'),
      urlUtils: require('../../../shared/url-utils').default,
      events: require('../../lib/common/events'),
    }),
  start: (service: HostEventsService) => service.subscribeEvents(),
  stop: (service: HostEventsService) => service.unsubscribeEvents(),
});
