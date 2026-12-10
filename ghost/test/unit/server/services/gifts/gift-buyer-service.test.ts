import assert from 'node:assert/strict';
import sinon from 'sinon';
import type { Knex } from 'knex';
import {
  GiftBuyerService,
  type OpenGiftView,
} from '../../../../../core/server/services/gifts/gift-buyer-service';
import type { Gift } from '../../../../../core/server/services/gifts/gift';
import type { GiftDeliveryData } from '../../../../../core/server/services/gifts/gift-delivery-schema';
import { createLoggingFake } from '../../../../utils/logging-utils';
import { buildGift, buildGiftDelivery } from './utils';

const transacting = 'trx' as unknown as Knex.Transaction;

// Europe/London starts daylight saving on 2026-03-29, so 9:00 site time is
// 09:00Z before that day and 08:00Z from it.
const NOW = new Date('2026-03-01T12:00:00.000Z');
const PURCHASED_AT = new Date('2026-02-15T10:00:00.000Z');
const SCHEDULED_AT = new Date('2026-04-01T08:00:00.000Z');

describe('GiftBuyerService', function () {
  let clock: sinon.SinonFakeTimers;
  let gift: Gift;
  let delivery: GiftDeliveryData | null;
  let giftRepository: {
    getById: sinon.SinonStub;
    update: sinon.SinonStub;
    transaction: sinon.SinonStub;
  };
  let giftDeliveryRepository: {
    getByGiftId: sinon.SinonStub;
    updatePending: sinon.SinonStub;
  };
  let tiersService: { api: { read: sinon.SinonStub } };
  let giftDeliveryService: { dispatchForGift: sinon.SinonStub };
  let service: GiftBuyerService;

  beforeEach(function () {
    clock = sinon.useFakeTimers({ now: NOW, toFake: ['Date'] });
    gift = buildGift({
      token: 'gift-token',
      buyerName: 'Buyer',
      recipientName: 'Recipient',
      purchasedAt: PURCHASED_AT,
      expiresAt: new Date('2027-04-01T22:59:59.000Z'),
    });
    delivery = buildGiftDelivery({ status: 'pending', scheduledAt: SCHEDULED_AT });
    giftRepository = {
      getById: sinon.stub().callsFake(async () => gift),
      update: sinon.stub().resolves(undefined),
      transaction: sinon.stub().callsFake(async (callback) => callback(transacting)),
    };
    giftDeliveryRepository = {
      getByGiftId: sinon.stub().callsFake(async () => delivery),
      updatePending: sinon.stub().resolves(true),
    };
    tiersService = { api: { read: sinon.stub().resolves({ name: 'Supporter' }) } };
    giftDeliveryService = { dispatchForGift: sinon.stub().resolves(null) };
    service = new GiftBuyerService({
      giftRepository,
      giftDeliveryRepository,
      tiersService,
      giftDeliveryService,
      settingsCache: { get: () => 'Europe/London' },
      urlUtils: { getSiteUrl: () => 'https://example.com/' },
      logging: createLoggingFake(),
    });
  });

  afterEach(function () {
    clock.restore();
    sinon.restore();
  });

  describe('read', function () {
    const scheduledView = {
      id: 'gift_1',
      state: 'scheduled',
      tier_name: 'Supporter',
      cadence: 'year',
      duration: 1,
      buyer_name: 'Buyer',
      recipient_name: 'Recipient',
      recipient_email: 'recipient@example.com',
      delivery_date: '2026-04-01',
      today: '2026-03-01',
      max_delivery_date: '2027-02-15',
      supports_send_now: true,
      status: 'purchased',
      sent_at: null,
      link: null,
      expires_at: '2027-04-01T22:59:59.000Z',
    };
    const link = 'https://example.com/gift/gift-token';
    const sentAt = new Date('2026-02-20T09:00:00.000Z');

    const openGifts: Array<{
      name: string;
      delivery: Partial<GiftDeliveryData>;
      view: Partial<OpenGiftView>;
    }> = [
      { name: 'a pending delivery in the future', delivery: {}, view: { state: 'scheduled' } },
      {
        name: 'a pending delivery that is due',
        delivery: { scheduledAt: new Date('2026-03-01T09:00:00.000Z') },
        view: { state: 'sending', delivery_date: null, link },
      },
      {
        name: 'a delivery being sent',
        delivery: { status: 'sending' },
        view: { state: 'sending', delivery_date: null, link },
      },
      {
        name: 'a sent delivery',
        delivery: { status: 'sent', emailSentAt: sentAt },
        view: { state: 'sent', delivery_date: null, link, sent_at: sentAt.toISOString() },
      },
      {
        name: 'a delivery that bounced',
        delivery: { status: 'sent', emailSentAt: sentAt, outcome: 'permanent_failed' },
        view: { state: 'bounced', delivery_date: null, link, sent_at: sentAt.toISOString() },
      },
      {
        name: 'a delivery that failed',
        delivery: { status: 'failed' },
        view: { state: 'failed', delivery_date: null, link },
      },
    ];

    for (const testCase of openGifts) {
      it(`shows ${testCase.name} as ${testCase.view.state}, with its details`, async function () {
        delivery = buildGiftDelivery({
          status: 'pending',
          scheduledAt: SCHEDULED_AT,
          ...testCase.delivery,
        });

        assert.deepEqual(await service.read('gift_1'), { ...scheduledView, ...testCase.view });
        sinon.assert.calledOnceWithExactly(tiersService.api.read, 'tier_1', undefined);
      });
    }

    const finishedGifts: Array<{
      name: string;
      status: Gift['status'];
      delivery: Partial<GiftDeliveryData> | null;
      state: string;
    }> = [
      ...(['redeemed', 'consumed', 'expired', 'refunded'] as const).map((status) => ({
        name: `a ${status} gift`,
        status,
        delivery: { status: 'sent' as const, emailSentAt: sentAt },
        state: 'closed',
      })),
      {
        name: 'a cancelled delivery',
        status: 'purchased',
        delivery: { status: 'cancelled' },
        state: 'with_buyer',
      },
      {
        name: 'a gift without a delivery',
        status: 'purchased',
        delivery: null,
        state: 'with_buyer',
      },
    ];

    for (const testCase of finishedGifts) {
      it(`returns only the state and status of ${testCase.name}`, async function () {
        gift = buildGift({
          status: testCase.status,
          buyerName: 'Buyer',
          recipientName: 'Recipient',
          purchasedAt: PURCHASED_AT,
        });
        delivery = testCase.delivery && buildGiftDelivery(testCase.delivery);
        // Not needed to say why there is no page, so it can't get in the way.
        tiersService.api.read.resolves(null);

        assert.deepEqual(await service.read('gift_1'), {
          state: testCase.state,
          status: testCase.status,
        });
      });
    }

    it('returns only the expired status for a bounced gift before cleanup', async function () {
      gift = buildGift({ status: 'purchased', expiresAt: new Date(NOW.getTime() - 1) });
      delivery = buildGiftDelivery({ status: 'sent', outcome: 'permanent_failed' });

      assert.deepEqual(await service.read('gift_1'), { state: 'closed', status: 'expired' });
      sinon.assert.notCalled(tiersService.api.read);
    });

    it('treats a missing gift and an unpaid checkout as not found', async function () {
      const notFound = { errorType: 'NotFoundError', code: 'GIFT_NOT_FOUND' };

      giftRepository.getById.resolves(null);
      await assert.rejects(service.read('gift_1'), notFound);

      giftRepository.getById.resolves(buildGift({ status: 'payment_pending' }));
      await assert.rejects(service.read('gift_1'), notFound);
      sinon.assert.notCalled(giftDeliveryRepository.getByGiftId);
    });
  });

  describe('editDelivery', function () {
    it('locks the gift, then reads its delivery with a locking read, in one transaction', async function () {
      await service.editDelivery('gift_1', { recipientEmail: 'new@example.com' });

      sinon.assert.calledOnce(giftRepository.transaction);
      sinon.assert.calledWithExactly(tiersService.api.read, 'tier_1', { transacting });
      sinon.assert.calledWith(giftRepository.getById, 'gift_1', { transacting, forUpdate: true });
      sinon.assert.calledWith(giftDeliveryRepository.getByGiftId, 'gift_1', {
        transacting,
        forUpdate: true,
      });
      assert.ok(
        giftRepository.getById.firstCall.calledBefore(giftDeliveryRepository.getByGiftId.firstCall),
      );
    });

    it('changes only the address when no day is picked', async function () {
      await service.editDelivery('gift_1', { recipientEmail: 'new@example.com' });

      sinon.assert.calledOnceWithExactly(
        giftDeliveryRepository.updatePending,
        'delivery_1',
        { recipientEmail: 'new@example.com', scheduledAt: undefined },
        { transacting },
      );
      sinon.assert.notCalled(giftRepository.update);
      sinon.assert.calledOnceWithExactly(giftDeliveryService.dispatchForGift, { giftId: 'gift_1' });
      assert.ok(giftDeliveryService.dispatchForGift.calledAfter(giftRepository.transaction));
    });

    it('returns the saved address even if dispatch fails after commit', async function () {
      giftDeliveryService.dispatchForGift.rejects(new Error('scheduler unavailable'));

      const result = await service.editDelivery('gift_1', { recipientEmail: 'new@example.com' });

      assert.ok('recipient_email' in result);
      assert.equal(result.recipient_email, 'new@example.com');
    });

    it('returns the saved date when reloading the gift fails after commit', async function () {
      giftRepository.getById.onSecondCall().rejects(new Error('reload unavailable'));

      const result = await service.editDelivery('gift_1', {
        schedule: { date: '2026-04-15', sendNow: false },
      });

      assert.ok('delivery_date' in result);
      assert.equal(result.delivery_date, '2026-04-15');
    });

    it('sends at 9:00 site time on a future day, re-anchoring the expiry by the checkout rule', async function () {
      await service.editDelivery('gift_1', { schedule: { date: '2026-04-15', sendNow: false } });

      const changes = giftDeliveryRepository.updatePending.firstCall.args[1];
      assert.equal(changes.scheduledAt.toISOString(), '2026-04-15T08:00:00.000Z');
      assert.equal(changes.recipientEmail, undefined);

      const saved: Gift = giftRepository.update.firstCall.args[0];
      assert.equal(saved.expiresAt?.toISOString(), '2027-04-15T22:59:59.999Z');
      assert.equal(saved.token, 'gift-token');
      assert.equal(saved.purchasedAt?.toISOString(), PURCHASED_AT.toISOString());
      sinon.assert.calledWith(giftRepository.update, sinon.match.any, { transacting });
    });

    it('keeps 9:00 site time on the day daylight saving starts', async function () {
      await service.editDelivery('gift_1', { schedule: { date: '2026-03-29', sendNow: false } });

      const changes = giftDeliveryRepository.updatePending.firstCall.args[1];
      assert.equal(changes.scheduledAt.toISOString(), '2026-03-29T08:00:00.000Z');
    });

    it('sends at 9:00 site time outside daylight saving', async function () {
      await service.editDelivery('gift_1', { schedule: { date: '2026-03-28', sendNow: false } });

      const changes = giftDeliveryRepository.updatePending.firstCall.args[1];
      assert.equal(changes.scheduledAt.toISOString(), '2026-03-28T09:00:00.000Z');
    });

    it('does not send immediately when a scheduled date rolls into today', async function () {
      await assert.rejects(
        service.editDelivery('gift_1', { schedule: { date: '2026-03-01', sendNow: false } }),
        {
          code: 'GIFT_DELIVERY_DAY_CHANGED',
          property: 'delivery_date',
        },
      );
      sinon.assert.notCalled(giftDeliveryRepository.updatePending);
      sinon.assert.notCalled(giftRepository.update);
      sinon.assert.notCalled(giftDeliveryService.dispatchForGift);
    });

    it('sends now when explicitly requested for today, with the claim window running from now', async function () {
      await service.editDelivery('gift_1', { schedule: { date: '2026-03-01', sendNow: true } });

      const changes = giftDeliveryRepository.updatePending.firstCall.args[1];
      assert.equal(changes.scheduledAt.toISOString(), NOW.toISOString());

      const saved: Gift = giftRepository.update.firstCall.args[0];
      assert.equal(saved.expiresAt?.toISOString(), '2027-03-01T23:59:59.999Z');
      sinon.assert.calledOnceWithExactly(giftDeliveryService.dispatchForGift, { giftId: 'gift_1' });
    });

    it('accepts the last day a year after the purchase', async function () {
      await service.editDelivery('gift_1', { schedule: { date: '2027-02-15', sendNow: false } });

      sinon.assert.calledOnce(giftDeliveryRepository.updatePending);
    });

    const refusedDays = [
      { date: '2026-02-28', message: 'Choose today or a later date' },
      { date: '2027-02-16', message: 'Choose a date within a year of the purchase' },
      { date: '2026-02-30', message: 'Choose today or a later date' },
      { date: 'next week', message: 'Choose today or a later date' },
      { date: '2026-3-15', message: 'Choose today or a later date' },
    ];

    for (const { date, message } of refusedDays) {
      it(`refuses ${date}`, async function () {
        await assert.rejects(
          service.editDelivery('gift_1', { schedule: { date: date, sendNow: false } }),
          {
            errorType: 'ValidationError',
            message,
          },
        );
        sinon.assert.notCalled(giftDeliveryRepository.updatePending);
        sinon.assert.notCalled(giftRepository.update);
        sinon.assert.notCalled(giftDeliveryService.dispatchForGift);
      });
    }

    const unchangeable: Array<{
      name: string;
      gift?: Parameters<typeof buildGift>[0];
      delivery: Partial<GiftDeliveryData> | null;
    }> = [
      { name: 'being sent', delivery: { status: 'sending' } },
      { name: 'already due', delivery: { scheduledAt: new Date('2026-03-01T09:00:00.000Z') } },
      { name: 'sent', delivery: { status: 'sent' } },
      { name: 'failed', delivery: { status: 'failed' } },
      { name: 'without a delivery', delivery: null },
      { name: 'redeemed', gift: { status: 'redeemed' }, delivery: {} },
    ];

    for (const testCase of unchangeable) {
      it(`refuses changes to a gift that is ${testCase.name}`, async function () {
        gift = buildGift({ purchasedAt: PURCHASED_AT, ...testCase.gift });
        delivery =
          testCase.delivery === null
            ? null
            : buildGiftDelivery({
                status: 'pending',
                scheduledAt: SCHEDULED_AT,
                ...testCase.delivery,
              });

        await assert.rejects(
          service.editDelivery('gift_1', { schedule: { date: '2026-04-15', sendNow: false } }),
          {
            errorType: 'BadRequestError',
            message: 'This gift can no longer be changed.',
            code: 'GIFT_NOT_CHANGEABLE',
          },
        );
        sinon.assert.notCalled(giftDeliveryRepository.updatePending);
        sinon.assert.notCalled(giftRepository.update);
        sinon.assert.notCalled(giftDeliveryService.dispatchForGift);
      });
    }

    it('refuses the change when the send started before the update', async function () {
      giftDeliveryRepository.updatePending.resolves(false);

      await assert.rejects(
        service.editDelivery('gift_1', { schedule: { date: '2026-04-15', sendNow: false } }),
        {
          errorType: 'BadRequestError',
          message: 'This gift can no longer be changed.',
          code: 'GIFT_NOT_CHANGEABLE',
        },
      );
      sinon.assert.notCalled(giftRepository.update);
      sinon.assert.notCalled(giftDeliveryService.dispatchForGift);
    });
  });
});
