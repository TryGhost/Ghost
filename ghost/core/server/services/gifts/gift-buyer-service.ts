import errors from '@tryghost/errors';
import type { GhostLogger } from '@tryghost/logging';
import { addDays, daysBetween, localDateOf, resolveTimeZone, startOfLocalDay } from '#support/time';
import { GIFT_MAX_SCHEDULE_DAYS, GIFT_SEND_HOUR } from './constants';
import type { Gift, GiftStatus } from './gift';
import type { GiftRepository, RepositoryTransactionOptions } from './gift-bookshelf-repository';
import type { GiftDeliveryRepository } from './gift-delivery-bookshelf-repository';
import type { GiftDeliveryData } from './gift-delivery-schema';

// The buyer's "Gift delivery details" page, opened from the signed link in a
// scheduled gift's receipt (see gift-manage-link.ts). It shows where the gift
// is, and lets the buyer change a scheduled gift's recipient address and send
// day until it goes out. The gift repositories read and write the rows, and
// sending is handed to GiftDeliveryService, so the email goes out the way a
// purchase sends it.

const DEFAULT_TIMEZONE = 'Etc/UTC';

interface GiftDeliveryDispatcher {
  dispatchForGift(input: { giftId: string }): Promise<unknown>;
}

interface TiersService {
  api: {
    read(
      idString: string,
      options?: Pick<RepositoryTransactionOptions, 'transacting'>,
    ): Promise<{ name: string } | null>;
  };
}

interface GiftBuyerServiceDeps {
  giftRepository: Pick<GiftRepository, 'getById' | 'update' | 'transaction'>;
  giftDeliveryRepository: Pick<GiftDeliveryRepository, 'getByGiftId' | 'updatePending'>;
  tiersService: TiersService;
  giftDeliveryService: GiftDeliveryDispatcher;
  settingsCache: { get(key: string): unknown };
  urlUtils: { getSiteUrl(): string };
  logging: Pick<GhostLogger, 'error'>;
}

/** Where a gift's email is, in the buyer's terms, while there's a page to show. */
type OpenGiftState = 'scheduled' | 'sending' | 'sent' | 'bounced' | 'failed';

/**
 * Nothing left to show: the gift was redeemed or has ended (closed), or it has
 * no email to follow (with_buyer).
 */
type FinishedGiftState = 'closed' | 'with_buyer';

type BuyerGiftStatus = Exclude<GiftStatus, 'payment_pending'>;

/**
 * What a finished gift's link returns: only what Portal needs to say why there
 * is no page. The link never expires, so it stops giving the gift's details.
 */
export interface FinishedGiftView {
  state: FinishedGiftState;
  /** Why a closed gift is closed: redeemed, consumed, expired or refunded. */
  status: BuyerGiftStatus;
}

/** What the buyer's page shows. No staff-only details. */
export interface OpenGiftView {
  id: string;
  state: OpenGiftState;
  tier_name: string;
  cadence: 'month' | 'year';
  duration: number;
  buyer_name: string | null;
  recipient_name: string | null;
  recipient_email: string | null;
  /** The scheduled send day, yyyy-MM-dd in the site's timezone. */
  delivery_date: string | null;
  /** The first day the buyer may pick, yyyy-MM-dd in the site's timezone. */
  today: string;
  /** The latest day the gift can be sent: a year from its purchase. */
  max_delivery_date: string;
  supports_send_now: true;
  status: BuyerGiftStatus;
  sent_at: string | null;
  /**
   * The gift link, only once the email has gone or couldn't go (the buyer may
   * then share it themselves). Never while it's scheduled, when the buyer
   * already has it in their receipt.
   */
  link: string | null;
  expires_at: string | null;
}

export type BuyerGiftView = OpenGiftView | FinishedGiftView;

type EditDeliveryCommand = {
  recipientEmail?: string;
  schedule?: { date: string; sendNow: boolean };
};

interface BuyerGift {
  gift: Gift;
  status: BuyerGiftStatus;
  delivery: GiftDeliveryData | null;
}

// Portal tells this refusal from a failed save by its code: trying again can't help.
const notChangeable = () =>
  new errors.BadRequestError({
    message: 'This gift can no longer be changed.',
    code: 'GIFT_NOT_CHANGEABLE',
  });

const iso = (date: Date | null | undefined): string | null => (date ? date.toISOString() : null);

const MINUTE_MS = 60 * 1000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A yyyy-MM-dd string that names a real calendar day. */
const isCalendarDate = (date: string): boolean => {
  if (!ISO_DATE.test(date)) {
    return false;
  }
  try {
    return addDays(date, 0) === date;
  } catch {
    return false;
  }
};

/** Minutes past midnight on the wall clock of a timezone at an instant. */
const localMinutesOf = (epochMilliseconds: number, timeZone: string): number => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(epochMilliseconds);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return part('hour') * 60 + part('minute');
};

/**
 * The instant a calendar day's wall clock reads `hour`:00 in a timezone. A
 * daylight saving change earlier that day moves the clock, so the offset it
 * adds is taken back off.
 */
const atLocalHour = (date: string, hour: number, timeZone: string): Date => {
  const guess = startOfLocalDay(date, timeZone) + hour * 60 * MINUTE_MS;
  return new Date(guess + (hour * 60 - localMinutesOf(guess, timeZone)) * MINUTE_MS);
};

export class GiftBuyerService {
  private readonly deps: GiftBuyerServiceDeps;

  constructor(deps: GiftBuyerServiceDeps) {
    this.deps = deps;
  }

  async read(id: string): Promise<BuyerGiftView> {
    return this.viewOf(id, await this.load(id));
  }

  private async viewOf(
    id: string,
    buyerGift: BuyerGift,
    options?: Pick<RepositoryTransactionOptions, 'transacting'>,
  ): Promise<BuyerGiftView> {
    const { gift } = buyerGift;
    const state = this.stateOf(buyerGift);
    if (state === 'closed' || state === 'with_buyer') {
      const status =
        state === 'closed' && buyerGift.status === 'purchased' ? 'expired' : buyerGift.status;
      const finished: FinishedGiftView = { state, status };
      return finished;
    }

    const tier = await this.deps.tiersService.api.read(gift.tierId, options);
    if (!tier) {
      throw new errors.NotFoundError({ message: 'Gift not found' });
    }
    return this.toOpenView(id, state, buyerGift, tier.name);
  }

  /**
   * Changes a scheduled gift's address and send day. Once the email has gone,
   * or couldn't go, nothing here changes: the buyer shares the gift link
   * themselves. The gift link stays the same, so the receipt's copy keeps
   * working.
   */
  async editDelivery(id: string, command: EditDeliveryCommand): Promise<BuyerGiftView> {
    const { recipientEmail, schedule } = command;

    const committed = await this.deps.giftRepository.transaction(async (transacting) => {
      // The gift's row lock comes first, as in every gift flow, and the
      // delivery is read with a locking read, as it decides what is written.
      const buyerGift = await this.load(id, { transacting, forUpdate: true });
      const { gift, delivery } = buyerGift;
      if (!delivery || this.stateOf(buyerGift) !== 'scheduled') {
        throw notChangeable();
      }
      const scheduledAt =
        schedule !== undefined
          ? this.resolveDeliveryDate(schedule.date, gift.purchasedAt, schedule.sendNow)
          : undefined;

      if (recipientEmail !== undefined || scheduledAt !== undefined) {
        const changed = await this.deps.giftDeliveryRepository.updatePending(
          delivery.id,
          { recipientEmail, scheduledAt },
          { transacting },
        );
        if (!changed) {
          throw notChangeable();
        }
      }

      // The claim window runs from the send day, as it does at purchase. A
      // new day of today sends now, so the window runs from now.
      let savedGift = gift;
      if (scheduledAt !== undefined) {
        const rescheduled = gift.reanchorExpiry(scheduledAt, this.siteZone());
        if (!rescheduled) {
          throw notChangeable();
        }
        await this.deps.giftRepository.update(rescheduled, { transacting });
        savedGift = rescheduled;
      }

      // Prepare the response before commit so a later lookup failure cannot
      // make the buyer retry an edit that has already been saved.
      return this.viewOf(
        id,
        {
          ...buyerGift,
          gift: savedGift,
          delivery: {
            ...delivery,
            recipientEmail: recipientEmail ?? delivery.recipientEmail,
            scheduledAt: scheduledAt ?? delivery.scheduledAt,
          },
        },
        { transacting },
      );
    });

    try {
      await this.deps.giftDeliveryService.dispatchForGift({ giftId: id });
    } catch (err) {
      // The pending delivery remains eligible for the recovery job.
      this.deps.logging.error(
        { err, giftId: id },
        'Failed to dispatch gift delivery after saving changes',
      );
      return committed;
    }

    try {
      return await this.read(id);
    } catch (err) {
      this.deps.logging.error(
        { err, giftId: id },
        'Failed to reload gift delivery after saving changes',
      );
      return committed;
    }
  }

  private async load(id: string, options: RepositoryTransactionOptions = {}): Promise<BuyerGift> {
    const gift = await this.deps.giftRepository.getById(id, options);
    if (!gift || gift.status === 'payment_pending') {
      // The answer a wrong key gets, so Portal can tell a wrong link by its code.
      throw new errors.NotFoundError({ message: 'Gift not found.', code: 'GIFT_NOT_FOUND' });
    }
    const delivery = await this.deps.giftDeliveryRepository.getByGiftId(id, options);
    return { gift, status: gift.status, delivery };
  }

  private stateOf({ gift, status, delivery }: BuyerGift): BuyerGiftView['state'] {
    if (status !== 'purchased' || gift.isPastClaimDeadline()) {
      return 'closed';
    }
    if (!delivery || delivery.status === 'cancelled') {
      return 'with_buyer';
    }
    if (delivery.status === 'failed') {
      return 'failed';
    }
    if (delivery.outcome === 'permanent_failed') {
      return 'bounced';
    }
    if (
      delivery.status === 'pending' &&
      delivery.scheduledAt &&
      delivery.scheduledAt.getTime() > Date.now()
    ) {
      return 'scheduled';
    }
    if (delivery.status === 'pending' || delivery.status === 'sending') {
      return 'sending';
    }
    return 'sent';
  }

  private toOpenView(
    id: string,
    state: OpenGiftState,
    { gift, status, delivery }: BuyerGift,
    tierName: string,
  ): OpenGiftView {
    const zone = this.siteZone();
    const siteUrl = this.deps.urlUtils.getSiteUrl().replace(/\/$/, '');
    return {
      id,
      state,
      tier_name: tierName,
      cadence: gift.cadence,
      duration: gift.duration,
      buyer_name: gift.buyerName,
      recipient_name: gift.recipientName,
      recipient_email: delivery?.recipientEmail ?? null,
      delivery_date:
        state === 'scheduled' && delivery?.scheduledAt
          ? localDateOf(delivery.scheduledAt.getTime(), zone)
          : null,
      today: localDateOf(Date.now(), zone),
      // The calendar's last day: a year from the purchase, not from today.
      max_delivery_date: this.latestDeliveryDay(gift.purchasedAt),
      supports_send_now: true,
      status,
      sent_at: iso(delivery?.emailSentAt),
      link: state === 'scheduled' ? null : `${siteUrl}/gift/${gift.token}`,
      expires_at: iso(gift.expiresAt),
    };
  }

  private siteZone(): string {
    const zone = this.deps.settingsCache.get('timezone');
    return typeof zone === 'string' && resolveTimeZone(zone) !== null ? zone : DEFAULT_TIMEZONE;
  }

  /**
   * The latest day a gift can be sent: a year from the day it was bought, the
   * same last day checkout offers. Changing the date never moves this, so a
   * gift can't be pushed out (and its claim window with it) indefinitely.
   */
  private latestDeliveryDay(purchasedAt: Date | null): string {
    const bought = purchasedAt ? purchasedAt.getTime() : Date.now();
    return addDays(localDateOf(bought, this.siteZone()), GIFT_MAX_SCHEDULE_DAYS);
  }

  /**
   * The new send time for a picked day. Today means now: a time rather than
   * none, as none marks a gift sent at checkout, whose receipt already says it
   * is on its way. This buyer's receipt gives the old day, and perhaps the old
   * address, so they are told once it has gone.
   */
  private resolveDeliveryDate(date: string, purchasedAt: Date | null, sendNow: boolean): Date {
    const zone = this.siteZone();
    const now = new Date();
    const today = localDateOf(now.getTime(), zone);

    if ((date === today) !== sendNow) {
      throw new errors.ValidationError({
        message: 'The site date changed. Reopen the link to confirm the delivery date.',
        code: 'GIFT_DELIVERY_DAY_CHANGED',
        property: 'delivery_date',
      });
    }
    if (!isCalendarDate(date) || daysBetween(today, date) < 0) {
      throw new errors.ValidationError({
        message: 'Choose today or a later date',
        property: 'delivery_date',
      });
    }
    if (daysBetween(date, this.latestDeliveryDay(purchasedAt)) < 0) {
      throw new errors.ValidationError({
        message: 'Choose a date within a year of the purchase',
        property: 'delivery_date',
      });
    }
    if (date === today) {
      return now;
    }
    return atLocalHour(date, GIFT_SEND_HOUR, zone);
  }
}
