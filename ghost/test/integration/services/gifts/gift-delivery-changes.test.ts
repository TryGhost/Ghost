import assert from 'node:assert/strict';
import type { GiftBookshelfRepository } from '../../../../core/server/services/gifts/gift-bookshelf-repository';
import type { GiftDeliveryBookshelfRepository } from '../../../../core/server/services/gifts/gift-delivery-bookshelf-repository';
import type { GiftBuyerService } from '../../../../core/server/services/gifts/gift-buyer-service';
import { createLoggingFake } from '../../../utils/logging-utils';

// Loaded with require, as the models are, so both share one copy of the filter module.
const {
  GiftBookshelfRepository: GiftRepositoryClass,
} = require('../../../../core/server/services/gifts/gift-bookshelf-repository');
const {
  GiftDeliveryBookshelfRepository: GiftDeliveryRepositoryClass,
} = require('../../../../core/server/services/gifts/gift-delivery-bookshelf-repository');
const {
  GiftBuyerService: GiftBuyerServiceClass,
} = require('../../../../core/server/services/gifts/gift-buyer-service');
const { agentProvider, fixtureManager } = require('../../../utils/e2e-framework');
const models = require('../../../../core/server/models');
const db = require('../../../../core/server/data/db');

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

// Database dates hold whole seconds.
const wholeSeconds = (time: number) => new Date(Math.floor(time / 1000) * 1000);

describe('Changing a scheduled gift delivery (integration)', function () {
  let giftRepository: GiftBookshelfRepository;
  let deliveryRepository: GiftDeliveryBookshelfRepository;
  let paidTierId: string;
  let giftSequence = 0;

  beforeAll(async function () {
    await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('newsletters', 'members:newsletters');

    const paidTier = await models.Product.findOne({ type: 'paid' }, { require: true });
    paidTierId = paidTier.id;
    giftRepository = new GiftRepositoryClass({ GiftModel: models.Gift, knex: models.Base.knex });
    deliveryRepository = new GiftDeliveryRepositoryClass({
      GiftDeliveryModel: models.GiftDelivery,
      knex: models.Base.knex,
    });
  });

  afterEach(async function () {
    await models.GiftDelivery.query().del();
    await models.Gift.query().del();
  });

  async function createScheduledGift({
    deliveryStatus = 'pending',
    scheduledAt = wholeSeconds(Date.now() + 5 * DAY_MS),
  }: { deliveryStatus?: string; scheduledAt?: Date | null } = {}) {
    giftSequence += 1;
    const purchasedAt = wholeSeconds(Date.now() - DAY_MS);
    const gift = await models.Gift.add({
      token: `delivery-change-token-${giftSequence}`,
      buyer_email: `buyer-${giftSequence}@example.com`,
      buyer_member_id: null,
      buyer_name: 'Gift Buyer',
      recipient_name: 'Gift Recipient',
      personal_message: null,
      redeemer_member_id: null,
      tier_id: paidTierId,
      cadence: 'year',
      duration: 1,
      currency: 'usd',
      amount: 5000,
      stripe_checkout_session_id: `cs_change_${giftSequence}`,
      stripe_payment_intent_id: `pi_change_${giftSequence}`,
      checkout_started_at: new Date(purchasedAt.getTime() - HOUR_MS),
      consumes_at: null,
      expires_at: new Date(purchasedAt.getTime() + 370 * DAY_MS),
      status: 'purchased',
      purchased_at: purchasedAt,
      redeemed_at: null,
      consumed_at: null,
      expired_at: null,
      refunded_at: null,
      consumes_soon_reminder_sent_at: null,
    });
    const delivery = await models.GiftDelivery.add({
      gift_id: gift.id,
      recipient_email: `recipient-${giftSequence}@example.com`,
      status: deliveryStatus,
      scheduled_at: scheduledAt,
      started_at: deliveryStatus === 'sending' ? new Date() : null,
    });

    return { gift, delivery };
  }

  describe('GiftDeliveryBookshelfRepository.updatePending', function () {
    it('writes the new send time and address', async function () {
      const { delivery } = await createScheduledGift();
      const later = wholeSeconds(Date.now() + 20 * DAY_MS);

      const changed = await deliveryRepository.updatePending(delivery.id, {
        recipientEmail: 'new-recipient@example.com',
        scheduledAt: later,
      });

      assert.equal(changed, true);
      const reloaded = await deliveryRepository.getById(delivery.id);
      assert.equal(reloaded?.recipientEmail, 'new-recipient@example.com');
      assert.equal(reloaded?.scheduledAt?.toISOString(), later.toISOString());
      assert.equal(reloaded?.status, 'pending');
      // Stored the way every other scheduled time is, so the scheduler finds it.
      const scheduled = await deliveryRepository.findScheduledTimesForPurchasedGifts(new Date());
      assert.deepEqual(
        scheduled.map((time) => time.toISOString()),
        [later.toISOString()],
      );
    });

    it('keeps what it is not given', async function () {
      const { delivery } = await createScheduledGift();
      const scheduledAt = (await deliveryRepository.getById(delivery.id))?.scheduledAt;
      assert.ok(scheduledAt);

      assert.equal(
        await deliveryRepository.updatePending(delivery.id, {
          recipientEmail: 'only-address@example.com',
        }),
        true,
      );

      const reloaded = await deliveryRepository.getById(delivery.id);
      assert.equal(reloaded?.recipientEmail, 'only-address@example.com');
      assert.equal(reloaded?.scheduledAt?.getTime(), scheduledAt.getTime());
    });

    it('makes the delivery due at once when given the current time', async function () {
      const { delivery } = await createScheduledGift();
      // The end of a second: rounded up, the stored time would still be to come.
      const now = new Date(wholeSeconds(Date.now()).getTime() + 999);

      assert.equal(await deliveryRepository.updatePending(delivery.id, { scheduledAt: now }), true);

      const reloaded = await deliveryRepository.getById(delivery.id);
      assert.equal(reloaded?.scheduledAt?.toISOString(), wholeSeconds(now.getTime()).toISOString());
      const started = await deliveryRepository.tryStartDelivery(
        delivery.id,
        now,
        new Date(now.getTime() - HOUR_MS),
      );
      assert.equal(started?.status, 'sending');
    });

    it('refuses a delivery that is no longer pending', async function () {
      for (const deliveryStatus of ['sending', 'sent', 'failed', 'cancelled']) {
        const { delivery } = await createScheduledGift({ deliveryStatus });

        assert.equal(
          await deliveryRepository.updatePending(delivery.id, {
            recipientEmail: 'too-late@example.com',
            scheduledAt: wholeSeconds(Date.now() + 20 * DAY_MS),
          }),
          false,
          deliveryStatus,
        );

        const reloaded = await deliveryRepository.getById(delivery.id);
        assert.equal(reloaded?.status, deliveryStatus);
        assert.notEqual(reloaded?.recipientEmail, 'too-late@example.com');
      }
    });

    it('moves a due delivery later so a send now does not claim it', async function () {
      const { delivery } = await createScheduledGift({
        scheduledAt: wholeSeconds(Date.now() - HOUR_MS),
      });

      assert.equal(
        await deliveryRepository.updatePending(delivery.id, {
          scheduledAt: wholeSeconds(Date.now() + 3 * DAY_MS),
        }),
        true,
      );

      const now = new Date();
      const staleBefore = new Date(now.getTime() - HOUR_MS);
      assert.equal(await deliveryRepository.tryStartDelivery(delivery.id, now, staleBefore), null);
      const recoverable = await deliveryRepository.findRecoverableForPurchasedGifts(
        now,
        staleBefore,
        100,
      );
      assert.equal(recoverable.length, 0);
      assert.equal((await deliveryRepository.getById(delivery.id))?.status, 'pending');
    });

    it('writes inside the transaction it is given', async function () {
      const { delivery } = await createScheduledGift();

      await assert.rejects(
        giftRepository.transaction(async (transacting) => {
          await deliveryRepository.updatePending(
            delivery.id,
            { recipientEmail: 'rolled-back@example.com' },
            { transacting },
          );
          throw new Error('roll back');
        }),
        /roll back/,
      );

      assert.notEqual(
        (await deliveryRepository.getById(delivery.id))?.recipientEmail,
        'rolled-back@example.com',
      );
    });
  });

  describe('GiftBuyerService.editDelivery', function () {
    let buyerService: GiftBuyerService;
    let dispatched: string[];

    beforeEach(function () {
      dispatched = [];
      buyerService = new GiftBuyerServiceClass({
        giftRepository,
        giftDeliveryRepository: deliveryRepository,
        tiersService: { api: { read: async () => ({ name: 'Paid tier' }) } },
        giftDeliveryService: {
          dispatchForGift: async ({ giftId }: { giftId: string }) => {
            dispatched.push(giftId);
          },
        },
        settingsCache: { get: () => 'Etc/UTC' },
        urlUtils: { getSiteUrl: () => 'https://example.com/' },
        logging: createLoggingFake(),
      });
    });

    it('moves the send day and the claim window, and changes no other gift date', async function () {
      const { gift, delivery } = await createScheduledGift();
      const before = await db.knex('gifts').where({ id: gift.id }).first();
      const day = new Date(Date.now() + 10 * DAY_MS).toISOString().slice(0, 10);

      const view = await buyerService.editDelivery(gift.id, {
        recipientEmail: 'moved@example.com',
        schedule: { date: day, sendNow: false },
      });

      assert.ok(view.state === 'scheduled', view.state);
      assert.equal(view.delivery_date, day);
      assert.equal(view.recipient_email, 'moved@example.com');
      assert.deepEqual(dispatched, [gift.id]);

      const reloadedDelivery = await deliveryRepository.getById(delivery.id);
      assert.equal(reloadedDelivery?.scheduledAt?.toISOString(), `${day}T09:00:00.000Z`);
      assert.equal(reloadedDelivery?.recipientEmail, 'moved@example.com');

      // Checkout's rule: the end of the send day a claim window later, stored to the second.
      const after = await db.knex('gifts').where({ id: gift.id }).first();
      const expectedExpiry = new Date(Date.parse(`${day}T00:00:00.000Z`) + 366 * DAY_MS - 1000);
      assert.equal(new Date(after.expires_at).toISOString(), expectedExpiry.toISOString());
      assert.equal(view.expires_at, expectedExpiry.toISOString());

      for (const column of Object.keys(before)) {
        if (column === 'expires_at') {
          continue;
        }
        const was = before[column] instanceof Date ? before[column].getTime() : before[column];
        const is = after[column] instanceof Date ? after[column].getTime() : after[column];
        assert.equal(is, was, column);
      }

      const now = new Date();
      assert.equal(
        await deliveryRepository.tryStartDelivery(
          delivery.id,
          now,
          new Date(now.getTime() - HOUR_MS),
        ),
        null,
      );
    });

    it('refuses a gift whose send has started', async function () {
      const { gift } = await createScheduledGift({ deliveryStatus: 'sending' });

      await assert.rejects(
        buyerService.editDelivery(gift.id, { recipientEmail: 'late@example.com' }),
        { errorType: 'BadRequestError', message: 'This gift can no longer be changed.' },
      );
      assert.deepEqual(dispatched, []);
    });
  });
});
