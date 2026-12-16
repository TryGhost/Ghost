import domainEvents from '@tryghost/domain-events';
import type { Knex } from 'knex';
import logging from '@tryghost/logging';
import config from '../../../shared/config';
// @ts-expect-error This module lacks type definitions.
import labs from '../../../shared/labs';
import settingsCache from '../../../shared/settings-cache';
import urlUtils from '../../../shared/url-utils';
import { knex } from '../../data/db';
// @ts-expect-error This module lacks type definitions.
import lexicalLib from '../../lib/lexical';
// @ts-expect-error This module lacks type definitions.
import requestExternal from '../../lib/request-external';
import { create as createTinybirdClient } from '../stats/utils/tinybird';
// @ts-expect-error This module lacks type definitions.
import TinybirdServiceWrapper from '../tinybird';
import { DEFAULT_EMAIL_DESIGN_SETTING_SLUG } from '../member-welcome-emails/constants';
import { enforceAutomationActivationLimit, getAutomationActivationLimit } from './automation-limit';
import { parseFakeWaitHoursMultiplier } from './fake-wait-hours-multiplier';
import type { TrackEmailClickedOptions } from './automations-repository-2';
import { createDatabaseAutomationsRepository2 } from './database-automations-repository-2';
import { createAutomationsApi2 } from './automations-api-2';

const fakeWaitHoursMultiplier = parseFakeWaitHoursMultiplier(
  config.get('automations:fakeWaitHoursMultiplier'),
);

const automationsApi = createAutomationsApi2({
  domainEvents,
  enforceActivationLimit: enforceAutomationActivationLimit,
  fakeWaitHoursMultiplier,
  getActivationLimit: getAutomationActivationLimit,
  getSiteId: () => config.get('tinybird:stats:id') || settingsCache.get('site_uuid'),
  getTinybirdClient,
  graphDependencies: {
    defaultEmailDesignSlug: DEFAULT_EMAIL_DESIGN_SETTING_SLUG,
    formatEmailLexical: (lexical) =>
      urlUtils.lexicalToTransformReady(lexical, {
        nodes: lexicalLib.nodes,
        transformMap: lexicalLib.urlTransformMap,
      }),
  },
  labs,
  repository: createDatabaseAutomationsRepository2({
    knex,
  }),
  urlUtils,
  validateEmailLexical: (lexical) => lexicalLib.validate(lexical),
});

function getTinybirdClient() {
  if (!config.get('tinybird:stats')) {
    return null;
  }
  try {
    const tinybirdService = TinybirdServiceWrapper.instance;
    if (!tinybirdService?.getToken()?.token) {
      return null;
    }
    return createTinybirdClient({
      config,
      request: requestExternal.extend({ retry: { limit: 0 } }),
      settingsCache,
      tinybirdService,
      logging,
    });
  } catch (error) {
    logging.error('Error preparing Tinybird automation stats client:', error);
    return null;
  }
}

export const {
  add,
  browse,
  browseActionLinks,
  browseRuns,
  deferStep,
  edit,
  fetchAndLockSteps,
  finishStepAndEnqueueNext,
  getAutomatedEmailRecipientsByMailgunIds,
  getMemberEnrollments,
  getNumberOfAutomations,
  hasActiveLabelAddedTrigger,
  markStepTerminal,
  notify,
  read,
  readPerformanceStats,
  readRunHistory,
  recordEmailSent,
  requestPoll,
  retryStep,
  trackEmailDeliveredAndOpened,
} = automationsApi;

export const trackEmailClicked = async (
  options: TrackEmailClickedOptions,
  connectionOptions: { transacting: Knex.Transaction },
) => automationsApi.trackEmailClicked(options, { connection: connectionOptions.transacting });
