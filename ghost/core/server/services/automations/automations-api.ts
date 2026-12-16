import domainEvents from '@tryghost/domain-events';
import type { Knex } from 'knex';
import errors from '@tryghost/errors';
import logging from '@tryghost/logging';
import tpl from '@tryghost/tpl';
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
import { validateAutomationData } from './automation-validation';
import type { EditAutomationData } from './automations-schemas';
import { createDatabaseAutomationsRepository } from './database-automations-repository';
import { parseFakeWaitHoursMultiplier } from './fake-wait-hours-multiplier';
import type { TrackEmailClickedOptions } from './automations-repository-2';
import { createDatabaseAutomationsRepository2 } from './database-automations-repository-2';
import { createAutomationsApi2 } from './automations-api-2';

const messages = { automationNotFound: 'Automation not found.' };

const fakeWaitHoursMultiplier = parseFakeWaitHoursMultiplier(
  config.get('automations:fakeWaitHoursMultiplier'),
);

const repository = createDatabaseAutomationsRepository({
  knex,
});

// NOTE: We are transitioning to this new API. This will be removed soon. See NY-1704.
const automationsApi2 = createAutomationsApi2({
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

export const browse = automationsApi2.browse;

export const getMemberEnrollments = automationsApi2.getMemberEnrollments.bind(automationsApi2);

export const getNumberOfAutomations = automationsApi2.getNumberOfAutomations.bind(automationsApi2);

export const hasActiveLabelAddedTrigger = automationsApi2.hasActiveLabelAddedTrigger;

export const read = automationsApi2.read;

export const readPerformanceStats = automationsApi2.readPerformanceStats.bind(automationsApi2);

export const browseRuns = automationsApi2.browseRuns;

export const readRunHistory = automationsApi2.readRunHistory.bind(automationsApi2);

export const browseActionLinks = automationsApi2.browseActionLinks.bind(automationsApi2);

export const add = automationsApi2.add;

export async function edit(automationId: string, data: EditAutomationData) {
  if ('actions' in data && data.actions !== undefined) {
    await validateAutomationData(data, (lexical) => lexicalLib.validate(lexical));
  }
  const automation = await repository.edit(automationId, data);
  if (!automation) {
    throw new errors.NotFoundError({
      message: tpl(messages.automationNotFound),
    });
  }
  return automation;
}

export const requestPoll = automationsApi2.requestPoll.bind(automationsApi2);

export const notify = automationsApi2.notify.bind(automationsApi2);

export const fetchAndLockSteps = automationsApi2.fetchAndLockSteps.bind(automationsApi2);
export const finishStepAndEnqueueNext =
  automationsApi2.finishStepAndEnqueueNext.bind(automationsApi2);
export const markStepTerminal = automationsApi2.markStepTerminal.bind(automationsApi2);

export const deferStep = automationsApi2.deferStep.bind(automationsApi2);

export const retryStep = automationsApi2.retryStep.bind(automationsApi2);

export const recordEmailSent = automationsApi2.recordEmailSent.bind(automationsApi2);

export const getAutomatedEmailRecipientsByMailgunIds =
  automationsApi2.getAutomatedEmailRecipientsByMailgunIds.bind(automationsApi2);

export const trackEmailDeliveredAndOpened =
  automationsApi2.trackEmailDeliveredAndOpened.bind(automationsApi2);

export const trackEmailClicked = async (
  options: TrackEmailClickedOptions,
  connectionOptions: { transacting: Knex.Transaction },
) => automationsApi2.trackEmailClicked(options, { connection: connectionOptions.transacting });
