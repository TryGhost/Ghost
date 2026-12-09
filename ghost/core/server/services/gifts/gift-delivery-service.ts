import ObjectID from 'bson-objectid';
import logging from '@tryghost/logging';
import type { GiftRepository, RepositoryTransactionOptions } from './gift-bookshelf-repository';
import type {
  GiftDeliveryOutcomeRecordResult,
  GiftDeliveryRepository,
} from './gift-delivery-bookshelf-repository';
import type { GiftDeliveryData } from './gift-delivery-schema';
import type { GiftCadence } from './gift-schema';
import type { Gift } from './gift';
import type { SignedFlushScheduler } from '../../adapters/scheduling/signed-flush-scheduler';
import { SendGiftDeliveryEvent } from './events/send-gift-delivery-event';
import { GIFT_DELIVERY_STALE_AFTER_MS } from './constants';

const DomainEvents = require('@tryghost/domain-events');

const RECOVERY_CONCURRENCY = 10;

// A delivery counts as scheduled only when its send time was still in the
// future at purchase: immediate deliveries have no scheduledAt, and a checkout
// that completes after its scheduled date sends straight away, so the buyer's
// purchase confirmation already covers the send.
function wasScheduledDelivery(delivery: GiftDeliveryData, gift: Gift): boolean {
  return Boolean(
    delivery.scheduledAt &&
    gift.purchasedAt &&
    delivery.scheduledAt.getTime() > gift.purchasedAt.getTime(),
  );
}

interface Tier {
  name: string;
  toJSON(): {
    benefits: string[];
  };
}

interface TiersService {
  api: {
    read(idString: string): Promise<Tier | null>;
  };
}

interface GiftEmailService {
  sendGiftDelivery(data: {
    recipientEmail: string;
    recipientName: string | null;
    buyerEmail: string;
    buyerName: string;
    personalMessage: string | null;
    token: string;
    tierName: string;
    benefits: string[];
    cadence: GiftCadence;
    duration: number;
    expiresAt: Date;
  }): Promise<{ providerMessageId: string | null }>;
  sendDeliveryFailureNotification(data: {
    buyerEmail: string;
    recipientEmail: string;
    token: string;
    expiresAt: Date;
  }): Promise<void>;
  sendGiftSentConfirmation(data: {
    buyerEmail: string;
    recipientEmail: string;
    token: string;
    expiresAt: Date;
  }): Promise<void>;
}

interface GiftDeliveryServiceDeps {
  giftRepository: Pick<GiftRepository, 'getById'>;
  giftDeliveryRepository: GiftDeliveryRepository;
  tiersService: TiersService;
  giftEmailService: GiftEmailService;
  giftEmailAnalytics: {
    schedule(): Promise<void>;
  };
  giftDeliveryScheduler: Pick<SignedFlushScheduler, 'scheduleAt' | 'rescheduleAll'>;
}

export interface GiftDeliveryRecoveryResult {
  sentCount: number;
  skippedCount: number;
  failedCount: number;
}

export interface GiftDeliveryDispatchResult {
  recipientEmail: string;
  scheduledAt: Date | null;
}

export class GiftDeliveryService {
  private readonly deps: GiftDeliveryServiceDeps;

  constructor(deps: GiftDeliveryServiceDeps) {
    this.deps = deps;
  }

  async createForCheckout(
    {
      giftId,
      recipientEmail,
      scheduledAt,
    }: { giftId: string; recipientEmail: string; scheduledAt: Date | null },
    options: RepositoryTransactionOptions = {},
  ): Promise<string> {
    const delivery: GiftDeliveryData = {
      id: new ObjectID().toHexString(),
      giftId,
      recipientEmail,
      status: 'pending',
      scheduledAt,
      startedAt: null,
      emailSentAt: null,
      emailProviderMessageId: null,
      outcome: 'unknown',
      outcomeAt: null,
      outcomeError: null,
    };

    await this.deps.giftDeliveryRepository.create(delivery, options);
    return delivery.id;
  }

  async getRecipientEmailForGift(
    giftToken: string,
    options: RepositoryTransactionOptions = {},
  ): Promise<string | null> {
    const delivery = await this.deps.giftDeliveryRepository.getByGiftToken(giftToken, options);

    return delivery?.recipientEmail ?? null;
  }

  async dispatchForGift({
    giftId,
  }: {
    giftId: string;
  }): Promise<GiftDeliveryDispatchResult | null> {
    const delivery = await this.deps.giftDeliveryRepository.getByGiftId(giftId);
    if (!delivery || delivery.status !== 'pending') {
      return delivery
        ? { recipientEmail: delivery.recipientEmail, scheduledAt: delivery.scheduledAt }
        : null;
    }

    if (delivery.scheduledAt && delivery.scheduledAt.getTime() > Date.now()) {
      await this.deps.giftDeliveryScheduler.scheduleAt(delivery.scheduledAt.getTime(), {
        deliveryId: delivery.id,
      });
      // The scheduled time can pass while the flush is being armed, in which
      // case the armed check skipped the job — fall through and send
      // now rather than leaving the delivery for the daily backstop.
      if (delivery.scheduledAt.getTime() > Date.now()) {
        return { recipientEmail: delivery.recipientEmail, scheduledAt: delivery.scheduledAt };
      }
    }

    DomainEvents.dispatch(SendGiftDeliveryEvent.create({ deliveryId: delivery.id }));
    return { recipientEmail: delivery.recipientEmail, scheduledAt: delivery.scheduledAt };
  }

  // Tells the buyer when a scheduled gift email is going out more than an
  // hour after the time they picked.
  private async notifyBuyerOfLateDelivery(delivery: GiftDeliveryData, gift: Gift): Promise<void> {
    const lateBy = delivery.scheduledAt ? Date.now() - delivery.scheduledAt.getTime() : 0;
    if (lateBy < 60 * 60 * 1000 || !gift.buyerEmail || !gift.expiresAt) {
      return;
    }

    await this.deps.giftEmailService.sendDeliveryFailureNotification({
      buyerEmail: gift.buyerEmail,
      recipientEmail: delivery.recipientEmail,
      token: gift.token,
      expiresAt: gift.expiresAt,
    });
  }

  async recoverPending(batchSize = 1000): Promise<GiftDeliveryRecoveryResult> {
    const result: GiftDeliveryRecoveryResult = {
      sentCount: 0,
      skippedCount: 0,
      failedCount: 0,
    };

    // A scheduled flush fires once, so drain until nothing recoverable
    // remains; the batch cap only bounds a pathological send that leaves
    // rows in the recoverable set.
    const maxBatches = 100;
    for (let batch = 0; batch < maxBatches; batch++) {
      const now = new Date();
      const staleBefore = new Date(now.getTime() - GIFT_DELIVERY_STALE_AFTER_MS);
      const deliveries = await this.deps.giftDeliveryRepository.findRecoverableForPurchasedGifts(
        now,
        staleBefore,
        batchSize,
      );

      let nextIndex = 0;
      const recoverNext = async () => {
        while (nextIndex < deliveries.length) {
          const { delivery, gift } = deliveries[nextIndex];
          nextIndex += 1;
          try {
            await this.notifyBuyerOfLateDelivery(delivery, gift);
            const deliveryResult = await this.send(delivery.id, gift);
            result[`${deliveryResult}Count`] += 1;
          } catch (err) {
            result.failedCount += 1;
            logging.error(
              {
                event: { name: 'gift_delivery.recovery_failed' },
                err,
                deliveryId: delivery.id,
              },
              'Failed to recover gift delivery',
            );
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(RECOVERY_CONCURRENCY, deliveries.length) }, recoverNext),
      );

      if (deliveries.length < batchSize) {
        break;
      }
    }

    return result;
  }

  async reschedulePending(): Promise<void> {
    await this.deps.giftDeliveryScheduler.rescheduleAll();
  }

  async cancelPendingForGift(
    token: string,
    options: RepositoryTransactionOptions = {},
  ): Promise<boolean> {
    return this.deps.giftDeliveryRepository.cancelPendingForGift(token, options);
  }

  async send(id: string, giftSnapshot?: Gift): Promise<'sent' | 'skipped' | 'failed'> {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - GIFT_DELIVERY_STALE_AFTER_MS);
    const delivery = await this.deps.giftDeliveryRepository.tryStartDelivery(id, now, staleBefore);

    if (!delivery) {
      return 'skipped';
    }

    const gift = giftSnapshot ?? (await this.deps.giftRepository.getById(delivery.giftId));
    if (!gift) {
      logging.error(
        {
          event: { name: 'gift_delivery.gift_missing' },
          deliveryId: delivery.id,
          giftId: delivery.giftId,
        },
        'Started gift delivery has no gift',
      );
      await this.deps.giftDeliveryRepository.markFailed(delivery.id);
      return 'failed';
    }

    // The cleanup job cancels the pending deliveries of gifts it expires, but
    // boot recovery runs without that sweep, so the deadline is checked here
    // too rather than mailing a link that is already dead.
    if (gift.status !== 'purchased' || !gift.expiresAt || gift.isPastClaimDeadline(now)) {
      await this.deps.giftDeliveryRepository.markCancelled(delivery.id);
      return 'skipped';
    }

    if (!gift.buyerEmail || !gift.buyerName) {
      logging.error(
        {
          event: { name: 'gift_delivery.buyer_details_missing' },
          deliveryId: delivery.id,
          giftId: delivery.giftId,
        },
        'Gift delivery is missing required buyer details',
      );
      await this.deps.giftDeliveryRepository.markFailed(delivery.id);
      return 'failed';
    }

    let tier: Tier | null;
    try {
      tier = await this.deps.tiersService.api.read(gift.tierId);
    } catch (err) {
      logging.error(
        {
          event: { name: 'gift_delivery.tier_read_failed' },
          err,
          deliveryId: delivery.id,
          giftId: delivery.giftId,
          tierId: gift.tierId,
        },
        'Failed to read tier for gift delivery',
      );
      await this.deps.giftDeliveryRepository.markFailed(delivery.id);
      return 'failed';
    }

    if (!tier) {
      logging.error(
        {
          event: { name: 'gift_delivery.tier_missing' },
          deliveryId: delivery.id,
          giftId: delivery.giftId,
          tierId: gift.tierId,
        },
        'Tier not found for gift delivery',
      );
      await this.deps.giftDeliveryRepository.markFailed(delivery.id);
      return 'failed';
    }

    let result: { providerMessageId: string | null };
    try {
      result = await this.deps.giftEmailService.sendGiftDelivery({
        recipientEmail: delivery.recipientEmail,
        recipientName: gift.recipientName,
        buyerEmail: gift.buyerEmail,
        buyerName: gift.buyerName,
        personalMessage: gift.personalMessage,
        token: gift.token,
        tierName: tier.name,
        benefits: tier.toJSON().benefits,
        cadence: gift.cadence,
        duration: gift.duration,
        expiresAt: gift.expiresAt!,
      });
    } catch (err) {
      logging.error(
        {
          event: { name: 'gift_delivery.acceptance_failed' },
          // The bulk mailer rejects with {error, messageData}; the rendered
          // message and recipient must stay out of the logs
          err: isMailgunRejection(err) ? err.error : err,
          deliveryId: delivery.id,
          giftId: delivery.giftId,
        },
        'Mail transport did not accept gift delivery',
      );
      await this.deps.giftDeliveryRepository.markFailed(delivery.id);
      return 'failed';
    }

    const sentAt = new Date();
    let persisted: boolean;
    let cancelledDuringSend = false;
    try {
      persisted = await this.deps.giftDeliveryRepository.markSent(
        delivery.id,
        sentAt,
        result.providerMessageId,
      );
    } catch (err) {
      logging.warn(
        {
          event: { name: 'gift_delivery.acceptance_persistence.retrying' },
          err,
          deliveryId: delivery.id,
        },
        'Retrying accepted gift delivery persistence',
      );

      try {
        persisted = await this.deps.giftDeliveryRepository.markSent(
          delivery.id,
          sentAt,
          result.providerMessageId,
        );
      } catch (retryErr) {
        logging.error(
          {
            event: { name: 'gift_delivery.acceptance_persistence.failed' },
            err: retryErr,
            deliveryId: delivery.id,
          },
          'Failed to persist accepted gift delivery',
        );

        try {
          await this.deps.giftDeliveryRepository.markFailed(delivery.id);
        } catch (markFailedErr) {
          logging.error(
            {
              event: { name: 'gift_delivery.acceptance_terminal_persistence.failed' },
              err: markFailedErr,
              deliveryId: delivery.id,
            },
            'Failed to move accepted gift delivery out of recovery',
          );
        }
        return 'failed';
      }
    }

    if (!persisted) {
      cancelledDuringSend = await this.deps.giftDeliveryRepository.recordCancelledAcceptance(
        delivery.id,
        sentAt,
        result.providerMessageId,
      );
    }

    if ((persisted || cancelledDuringSend) && result.providerMessageId) {
      try {
        await this.deps.giftEmailAnalytics.schedule();
      } catch (err) {
        logging.error('Failed to schedule gift delivery analytics', err);
      }
    }

    if (persisted && wasScheduledDelivery(delivery, gift)) {
      // Best effort: buyer confirmations have no durable retry state;
      // recipient delivery is unaffected.
      try {
        await this.deps.giftEmailService.sendGiftSentConfirmation({
          buyerEmail: gift.buyerEmail,
          recipientEmail: delivery.recipientEmail,
          token: gift.token,
          expiresAt: gift.expiresAt!,
        });
      } catch (err) {
        logging.error(
          {
            event: { name: 'gift_delivery.sent_confirmation.failed' },
            err,
            deliveryId: delivery.id,
            giftId: delivery.giftId,
          },
          'Failed to send gift sent confirmation to buyer',
        );
      }
    }

    if (persisted) {
      return 'sent';
    }

    if (cancelledDuringSend) {
      logging.info(
        {
          event: { name: 'gift_delivery.cancelled_during_send' },
          deliveryId: delivery.id,
          giftId: delivery.giftId,
        },
        'Gift delivery was cancelled while its email was in flight',
      );
      return 'skipped';
    }

    logging.error(
      {
        event: { name: 'gift_delivery.acceptance_persistence.failed' },
        deliveryId: delivery.id,
      },
      'Failed to persist accepted gift delivery',
    );
    return 'failed';
  }

  async recordOutcome(data: {
    providerMessageId: string;
    outcome: 'delivered' | 'temporary_failed' | 'permanent_failed';
    timestamp: Date;
    error: string | null;
  }): Promise<GiftDeliveryOutcomeRecordResult> {
    const result = await this.deps.giftDeliveryRepository.recordOutcome(data);

    if (result === 'recorded' && data.outcome === 'permanent_failed') {
      await this.notifyBuyerOfDeliveryFailure(data.providerMessageId);
    }

    return result;
  }

  private async notifyBuyerOfDeliveryFailure(providerMessageId: string): Promise<void> {
    try {
      const delivery =
        await this.deps.giftDeliveryRepository.getByProviderMessageId(providerMessageId);
      if (!delivery) {
        logging.warn(
          {
            event: { name: 'gift_delivery.failure_notification.skipped' },
            reason: 'delivery_missing',
            providerMessageId,
          },
          'Skipped gift delivery failure notification',
        );
        return;
      }

      const gift = await this.deps.giftRepository.getById(delivery.giftId);
      if (!gift || !gift.checkRedeemable(null).redeemable || !gift.expiresAt || !gift.buyerEmail) {
        logging.warn(
          {
            event: { name: 'gift_delivery.failure_notification.skipped' },
            reason: gift ? 'gift_not_redeemable' : 'gift_missing',
            giftId: delivery.giftId,
            deliveryId: delivery.id,
          },
          'Skipped gift delivery failure notification',
        );
        return;
      }

      await this.deps.giftEmailService.sendDeliveryFailureNotification({
        buyerEmail: gift.buyerEmail,
        recipientEmail: delivery.recipientEmail,
        token: gift.token,
        expiresAt: gift.expiresAt,
      });

      logging.info(
        {
          event: { name: 'gift_delivery.failure_notification.sent' },
          giftId: delivery.giftId,
          deliveryId: delivery.id,
        },
        'Sent gift delivery failure notification to buyer',
      );
    } catch (err) {
      logging.error(
        {
          event: { name: 'gift_delivery.failure_notification.failed' },
          err,
          providerMessageId,
        },
        'Failed to send gift delivery failure notification to buyer',
      );
    }
  }
}

function isMailgunRejection(err: unknown): err is { error: unknown; messageData: unknown } {
  return typeof err === 'object' && err !== null && 'error' in err && 'messageData' in err;
}
