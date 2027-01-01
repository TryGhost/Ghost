import type { SchedulerAdapter } from '@tryghost/adapter-base-scheduling';
import type { InternalKeys } from '../internal-keys';
import type { CheckoutService } from '../stripe-checkout-config';
import { GiftBookshelfRepository } from './gift-bookshelf-repository';
import { GiftDeliveryBookshelfRepository } from './gift-delivery-bookshelf-repository';
import { GiftDeliveryService } from './gift-delivery-service';
import { GiftBuyerService } from './gift-buyer-service';
import { GiftService } from './gift-service';
import { SignedFlushScheduler } from '../../adapters/scheduling/signed-flush-scheduler';
import { GiftEmailService } from './gift-email-service';
import { GiftController } from './gift-controller';
import { SendGiftDeliveryEvent } from './events/send-gift-delivery-event';
import { tracer } from '../../lib/tracing';
import { trackOutcome } from '../../lib/tracing/outcome';
import { giftsTracking } from './tracking';

export interface GiftServiceInitOptions {
  apiUrl: string;
  schedulerAdapter: SchedulerAdapter & { rescheduleOnBoot?: boolean };
  internalKeys: InternalKeys;
  /** Decides the checkout a gift opens. */
  checkouts: Pick<CheckoutService, 'read'>;
}

// Constructed by init() at boot, once the database and scheduling adapter are ready.
// Under the dev/test loader (tsx) these compile to getter-only exports, so tests
// can't assign to them — stub the module load instead (see
// test/unit/server/web/gift-preview/controller.test.js).
export let controller: GiftController | undefined;
export let service: GiftService | undefined;

export let deliveryService: GiftDeliveryService | undefined;

// Persistent scheduling adapters keep their queue across restarts and opt out
// of boot-time rebuilds (same contract post scheduling honours in boot.js).
let rescheduleDeliveriesOnBoot = true;

export function init(options: GiftServiceInitOptions): void {
  if (service) {
    return;
  }

  const {
    Base: BaseModel,
    Gift: GiftModel,
    GiftDelivery: GiftDeliveryModel,
    MemberStripeCustomer: StripeCustomerModel,
  } = require('../../models');
  const GiftCheckoutAdapter = require('./gift-checkout-adapter');
  const membersService = require('../members');
  const tiers = require('../tiers').default;
  // Boot builds gifts before tiers initializes, so gifts read the tiers API when they use it.
  const tiersService = {
    get api() {
      return tiers.service.api;
    },
  };
  const staffService = require('../staff').default;
  const DomainEvents = require('@tryghost/domain-events');
  const logging = require('@tryghost/logging');
  const { SubscriptionActivatedEvent } = require('../../../shared/events');
  const StartGiftReminderFlushEvent = require('./events/start-gift-reminder-flush-event');
  const { StartGiftDeliveryFlushEvent } = require('./events/start-gift-delivery-flush-event');
  const emailAnalyticsJobs = require('../email-analytics/jobs');

  const { GhostMailer } = require('../../lib/mail');
  const MailgunClient = require('../../lib/mailgun/mailgun-client');
  const config = require('../../../shared/config');
  const settingsCache = require('../../../shared/settings-cache');
  const urlUtils = require('../../../shared/url-utils').default;
  const settingsHelpers = require('../settings-helpers');
  const { formatAddressForDelivery } = require('../../lib/mail/format-address-for-delivery');
  const { blogIcon } = require('../../../server/lib/image');
  const { t } = require('../../../shared/i18n');

  const repository = new GiftBookshelfRepository({
    GiftModel,
    knex: BaseModel.knex,
  });
  const deliveryRepository = new GiftDeliveryBookshelfRepository({
    GiftDeliveryModel,
    knex: BaseModel.knex,
  });
  const checkoutAdapter = new GiftCheckoutAdapter({
    StripeCustomerModel,
    getStripeApi: () => require('../stripe').api,
    checkouts: options.checkouts,
  });

  const giftEmailService = new GiftEmailService({
    config,
    transactionalMailer: new GhostMailer(),
    bulkMailer: new MailgunClient({ config, settings: settingsCache }),
    settingsCache,
    urlUtils,
    getFromAddress: () => formatAddressForDelivery(settingsHelpers.getDefaultEmail()),
    getReplyToAddress: () => settingsHelpers.getMembersSupportAddress(),
    blogIcon,
    t,
    getManageSecret: () => settingsHelpers.getMembersValidationKey() ?? null,
  });
  const giftDeliveryScheduler = new SignedFlushScheduler({
    apiUrl: options.apiUrl,
    adapter: options.schedulerAdapter,
    internalKeys: options.internalKeys,
    endpoint: ['gifts', 'flush_deliveries'],
    name: 'gift_delivery',
    findScheduledTimes: async () => {
      const scheduled = await deliveryRepository.findScheduledTimesForPurchasedGifts(new Date());
      return scheduled.map((scheduledAt) => scheduledAt.getTime());
    },
  });
  const giftDeliveryService = new GiftDeliveryService({
    giftRepository: repository,
    giftDeliveryRepository: deliveryRepository,
    tiersService,
    giftEmailService,
    giftEmailAnalytics: {
      schedule: () => emailAnalyticsJobs.scheduleRecurringGiftDeliveriesJob(true),
    },
    giftDeliveryScheduler,
  });

  const giftReminderScheduler = new SignedFlushScheduler({
    apiUrl: options.apiUrl,
    adapter: options.schedulerAdapter,
    internalKeys: options.internalKeys,
    endpoint: ['gifts', 'flush_reminders'],
    name: 'gift_reminder',
    legacyDelaysMs: [0],
    findScheduledTimes: async () => {
      const pending = await repository.findUnsentReminders();
      return pending
        .map((gift) => gift.reminderDueAt()?.getTime())
        .filter((time): time is number => time !== undefined);
    },
  });
  const giftService = new GiftService({
    giftRepository: repository,
    giftDeliveryService,
    get memberRepository() {
      return membersService.api.members;
    },
    tiersService,
    giftEmailService,
    get staffServiceEmails() {
      return staffService.service.emails;
    },
    giftReminderScheduler,
    checkoutAdapter,
    settingsCache,
    tracking: giftsTracking({ tracer, trackOutcome }),
  });

  service = giftService;
  deliveryService = giftDeliveryService;
  const buyerService = new GiftBuyerService({
    giftRepository: repository,
    giftDeliveryRepository: deliveryRepository,
    tiersService,
    giftDeliveryService,
    settingsCache,
    urlUtils,
    logging,
  });
  rescheduleDeliveriesOnBoot = Boolean(options.schedulerAdapter.rescheduleOnBoot);
  controller = new GiftController({
    service: giftService,
    buyerService,
    getManageSecret: () => settingsHelpers.getMembersValidationKey() ?? null,
  });

  DomainEvents.subscribe(
    SubscriptionActivatedEvent,
    async (event: { data: { memberId: string } }) => {
      try {
        await giftService.handlePaidSubscriptionActivation(event.data.memberId);
      } catch (err) {
        logging.error(err, 'Failed to consume gift on paid subscription activation');
      }
    },
  );

  DomainEvents.subscribe(StartGiftReminderFlushEvent, async () => {
    const start = Date.now();
    logging.info('[Background Job] send-gift-reminders started');
    try {
      const { remindedCount, skippedCount, failedCount } = await giftService.processReminders();

      logging.info(
        `[Background Job] send-gift-reminders completed in ${Date.now() - start}ms: ${remindedCount} sent, ${skippedCount} not due, ${failedCount} rejected`,
      );
    } catch (err) {
      logging.error(
        err,
        `[Background Job] send-gift-reminders failed after ${Date.now() - start}ms`,
      );
    }
  });

  DomainEvents.subscribe(StartGiftDeliveryFlushEvent, async () => {
    const start = Date.now();
    try {
      const { sentCount, skippedCount, failedCount } = await giftDeliveryService.recoverPending();
      logging.info(
        `Processed ${sentCount} due gift deliveries, skipped ${skippedCount}, failed ${failedCount} in ${Date.now() - start}ms`,
      );
    } catch (err) {
      logging.error(err, 'Failed to process due gift deliveries');
    }
  });

  DomainEvents.subscribe(SendGiftDeliveryEvent, async (event: { data: { deliveryId: string } }) => {
    const start = Date.now();
    try {
      const result = await giftDeliveryService.send(event.data.deliveryId);
      logging.info(`Gift delivery ${event.data.deliveryId} ${result} in ${Date.now() - start}ms`);
    } catch (err) {
      logging.error(err, `Failed to process gift delivery ${event.data.deliveryId}`);
    }
  });
}

// Re-arms future deliveries and retries sends interrupted by a previous
// shutdown. Runs after all services initialise because recovery sends need
// tiers and members.
export async function recoverPendingDeliveries(): Promise<void> {
  if (!deliveryService) {
    return;
  }

  const logging = require('@tryghost/logging');

  if (rescheduleDeliveriesOnBoot) {
    try {
      await deliveryService.reschedulePending();
    } catch (err) {
      logging.error(err, 'Failed to reschedule pending gift deliveries');
    }
  }

  try {
    const { sentCount, skippedCount, failedCount } = await deliveryService.recoverPending();
    if (sentCount + skippedCount + failedCount > 0) {
      logging.info(
        `Gift delivery recovery: ${sentCount} sent, ${skippedCount} skipped, ${failedCount} failed`,
      );
    }
  } catch (err) {
    logging.error(err, 'Failed to recover pending gift deliveries');
  }
}
