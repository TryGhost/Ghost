import assert from 'node:assert/strict';
import type { Knex } from 'knex';
import type { PrometheusClient } from '@tryghost/prometheus-metrics';
import type { ConfigInstance } from '../../../shared/config/loader';
import type { GhostMetrics } from '@tryghost/metrics';
import type SettingsCache from '../../../shared/settings-cache';
import { EmailAnalyticsServiceWrapper } from './email-analytics-service-wrapper';
// @ts-expect-error This module lacks type definitions.
import { AGGREGATE_MEMBER_STATS_METRIC_NAME } from './newsletter-email-analytics-batch-processor';
// @ts-expect-error This module lacks type definitions.
import { NewsletterEmailAnalyticsBatchProcessor } from './newsletter-email-analytics-batch-processor';
// @ts-expect-error This module lacks type definitions.
import NewsletterEmailEventStorage from '../email-service/newsletter-email-event-storage';
// @ts-expect-error This module lacks type definitions.
import { EVENTS_PROCESSED_METRIC_NAME } from './email-event-processor';
import { EmailDeliveredEvent } from '../email-service/events/email-delivered-event';
import { EmailOpenedEvent } from '../email-service/events/email-opened-event';
import { EmailBouncedEvent } from '../email-service/events/email-bounced-event';
import { EmailTemporaryBouncedEvent } from '../email-service/events/email-temporary-bounced-event';
import { EmailUnsubscribedEvent } from '../email-service/events/email-unsubscribed-event';
import { SpamComplaintEvent } from '../email-service/events/spam-complaint-event';
import type membersService from '../members';
// @ts-expect-error This module lacks type definitions.
import type EmailSuppressionList from '../email-suppression-list';
// @ts-expect-error This module lacks type definitions.
import type { EmailRecipientFailure, EmailSpamComplaintEvent, Email } from '../../models';
import type DomainEvents from '@tryghost/domain-events';
import { Queries } from './lib/queries';
import { AUTOMATION_EMAIL_TAG } from '../member-welcome-emails/constants';
import type * as AutomationsApi from '../automations/automations-api';
import { AutomationEmailAnalyticsBatchProcessor } from './automation-email-analytics-batch-processor';
import { GiftEmailAnalyticsBatchProcessor } from './gift-email-analytics-batch-processor';
import type { GiftDeliveryService } from '../gifts/gift-delivery-service';
import { GIFT_DELIVERY_EMAIL_TAG } from '../gifts/constants';
import EmailAnalyticsFetchLatestJob from './jobs/email-analytics-fetch-latest-job';
import EmailAnalyticsAutomationFetchLatestJob from './jobs/email-analytics-automation-fetch-latest-job';
import EmailAnalyticsGiftFetchLatestJob from './jobs/email-analytics-gift-fetch-latest-job';

let newsletters: EmailAnalyticsServiceWrapper | undefined;
let automations: EmailAnalyticsServiceWrapper | undefined;
let gifts: EmailAnalyticsServiceWrapper | undefined;

export function getNewsletters(): EmailAnalyticsServiceWrapper {
  assert(newsletters, 'Newsletter email analytics should be initialized');
  return newsletters;
}

export function getAutomations(): EmailAnalyticsServiceWrapper {
  assert(automations, 'Automation email analytics should be initialized');
  return automations;
}

export function getGifts(): EmailAnalyticsServiceWrapper {
  assert(gifts, 'Gift email analytics should be initialized');
  return gifts;
}

type ShutdownRegistry = {
  registerPreStopTask(task: () => void, label?: string): void;
};

function registerShutdownTasks(ghostServer: ShutdownRegistry | undefined) {
  if (!ghostServer) {
    return;
  }
  for (const [name, wrapper] of [
    ['newsletters', newsletters],
    ['automations', automations],
    ['gifts', gifts],
  ] as const) {
    ghostServer.registerPreStopTask(
      () => wrapper?.onPreStop(),
      `Email analytics: ${name} (stop fetching)`,
    );
  }
}

export const init = ({
  automationsApi,
  config,
  db,
  domainEvents,
  emailSuppressionList,
  ghostServer,
  giftDeliveryService,
  membersRepository,
  models: { Email, EmailRecipientFailure, EmailSpamComplaintEvent },
  metrics,
  prometheusClient,
  settingsCache,
}: {
  automationsApi: Pick<
    typeof AutomationsApi,
    'getAutomatedEmailRecipientsByMailgunIds' | 'trackEmailDeliveredAndOpened'
  >;
  config: Pick<ConfigInstance, 'get'>;
  db: { knex: Knex };
  domainEvents: Pick<typeof DomainEvents, 'dispatch'>;
  emailSuppressionList: Pick<typeof EmailSuppressionList, 'removeComplaint' | 'removeUnsubscribe'>;
  ghostServer?: ShutdownRegistry;
  giftDeliveryService: Pick<GiftDeliveryService, 'recordOutcome'>;
  membersRepository: Pick<typeof membersService.api.members, 'get' | 'update'>;
  models: {
    Email: Email;
    EmailRecipientFailure: EmailRecipientFailure;
    EmailSpamComplaintEvent: EmailSpamComplaintEvent;
  };
  metrics: Pick<GhostMetrics, 'metric'>;
  prometheusClient: Pick<PrometheusClient, 'registerCounter' | 'getMetric'> | null;
  settingsCache: Pick<typeof SettingsCache, 'get'>;
}) => {
  if (newsletters) {
    // An in-process restart (test harness) keeps these instances but boots a
    // new server, whose stop must signal them and whose start re-arms them.
    for (const wrapper of [newsletters, automations, gifts]) {
      wrapper?.onStart();
    }
    registerShutdownTasks(ghostServer);
    return;
  }

  const queries = new Queries(db.knex);

  const newsletterEmailEventStorage = new NewsletterEmailEventStorage({
    config,
    db,
    membersRepository,
    models: {
      Email,
      EmailRecipientFailure,
      EmailSpamComplaintEvent,
    },
    emailSuppressionList,
    prometheusClient,
  });

  const newsletterMailgunTags = ['bulk-email'];
  const automationMailgunTags = [AUTOMATION_EMAIL_TAG];
  const giftMailgunTags = [GIFT_DELIVERY_EMAIL_TAG];
  const mailgunTagFromConfig = config.get('bulkEmail:mailgun:tag');
  if (mailgunTagFromConfig) {
    newsletterMailgunTags.push(mailgunTagFromConfig);
    automationMailgunTags.push(mailgunTagFromConfig);
    giftMailgunTags.push(mailgunTagFromConfig);
  }

  prometheusClient?.registerCounter({
    name: AGGREGATE_MEMBER_STATS_METRIC_NAME,
    help: 'Count of member stats aggregations',
  });
  prometheusClient?.registerCounter({
    name: EVENTS_PROCESSED_METRIC_NAME,
    help: 'Number of email analytics events processed',
    labelNames: ['event'],
  });

  newsletters = new EmailAnalyticsServiceWrapper({
    logName: 'newsletters',
    jobType: EmailAnalyticsFetchLatestJob.type,
    config,
    queries,
    mailgunTags: newsletterMailgunTags,
    jobNames: {
      latestNonOpened: 'email-analytics-latest-others',
      missing: 'email-analytics-missing',
      latestOpened: 'email-analytics-latest-opened',
      scheduled: 'email-analytics-scheduled',
    },
    cursorSeed: {
      tableName: 'email_recipients',
      eventColumns: {
        delivered: 'delivered_at',
        opened: 'opened_at',
        failed: 'failed_at',
      },
    },
    metrics,
    settingsCache,
    createEventProcessor: () =>
      new NewsletterEmailAnalyticsBatchProcessor({
        config,
        db,
        domainEvents,
        emailEvents: {
          EmailDeliveredEvent,
          EmailOpenedEvent,
          EmailBouncedEvent,
          EmailTemporaryBouncedEvent,
          EmailUnsubscribedEvent,
          SpamComplaintEvent,
        },
        eventStorage: newsletterEmailEventStorage,
        prometheusClient,
        queries,
      }),
  });

  automations = new EmailAnalyticsServiceWrapper({
    logName: 'automations',
    jobType: EmailAnalyticsAutomationFetchLatestJob.type,
    config,
    queries,
    mailgunTags: automationMailgunTags,
    jobNames: {
      latestNonOpened: 'email-analytics-automation-latest-others',
      missing: 'email-analytics-automation-missing',
      latestOpened: 'email-analytics-automation-latest-opened',
      scheduled: 'email-analytics-automation-scheduled',
    },
    cursorSeed: {
      tableName: 'automated_email_recipients',
      eventColumns: {
        delivered: 'delivered_at',
        opened: 'opened_at',
      },
    },
    metrics,
    settingsCache,
    createEventProcessor: () =>
      new AutomationEmailAnalyticsBatchProcessor({
        automationsApi,
      }),
  });

  gifts = new EmailAnalyticsServiceWrapper({
    logName: 'gifts',
    jobType: EmailAnalyticsGiftFetchLatestJob.type,
    config,
    queries,
    mailgunTags: giftMailgunTags,
    jobNames: {
      latestNonOpened: 'email-analytics-gifts-latest-others',
      missing: 'email-analytics-gifts-missing',
      latestOpened: 'email-analytics-gifts-latest-opened',
      scheduled: 'email-analytics-gifts-scheduled',
    },
    cursorSeed: {
      tableName: 'gift_deliveries',
      eventColumns: {
        delivered: 'outcome_at',
        failed: 'outcome_at',
      },
    },
    metrics,
    settingsCache,
    createEventProcessor: () => new GiftEmailAnalyticsBatchProcessor({ giftDeliveryService }),
  });

  registerShutdownTasks(ghostServer);
};
