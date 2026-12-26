import assert from 'node:assert/strict';
import errors from '@tryghost/errors';
import sinon from 'sinon';
import { signGiftManageKey } from '../../../../../core/server/services/gifts/gift-manage-link';
import { GiftController } from '../../../../../core/server/services/gifts/gift-controller';

describe('GiftController', function () {
  afterEach(function () {
    sinon.restore();
  });

  function createController() {
    const service = {
      getRedeemable: sinon.stub().resolves({
        token: 'gift-token',
        tier: { id: 'tier_1', name: 'Gold', description: null, benefits: [] },
      }),
      redeem: sinon.stub().resolves({
        token: 'gift-token',
        tier: { id: 'tier_1', name: 'Gold', description: null, benefits: [] },
      }),
    };
    const buyerService = { read: sinon.stub(), editDelivery: sinon.stub().resolves() };
    const controller = new GiftController({
      buyerService,
      getManageSecret: () => 'test-secret',
      service: service as any,
    });

    return { controller, service, buyerService };
  }

  describe('editing delivery', function () {
    const giftId = 'gift_1';
    const options = { gift_id: giftId, key: signGiftManageKey(giftId, 'test-secret') };

    for (const [field, value] of [
      ['recipient_email', 42],
      ['recipient_email', 'invalid'],
      ['delivery_date', 42],
      ['send_now', 'true'],
    ] as const) {
      it(`rejects invalid ${field} (${value}) before delegation`, async function () {
        const { controller, buyerService } = createController();
        await assert.rejects(
          controller.editDelivery({ options, data: { gifts: [{ [field]: value }] } }),
          {
            errorType: 'ValidationError',
            property: field,
          },
        );
        sinon.assert.notCalled(buyerService.editDelivery);
      });
    }

    it('accepts a partial update and normalizes its email address', async function () {
      const { controller, buyerService } = createController();
      await controller.editDelivery({
        options,
        data: { gifts: [{ recipient_email: '  new@example.com  ' }] },
      });
      sinon.assert.calledOnceWithExactly(buyerService.editDelivery, giftId, {
        recipientEmail: 'new@example.com',
      });
    });

    it('maps a legacy date-only request to a scheduled edit, not an immediate send', async function () {
      const { controller, buyerService } = createController();
      await controller.editDelivery({
        options,
        data: { gifts: [{ delivery_date: '2026-04-15' }] },
      });
      sinon.assert.calledOnceWithExactly(buyerService.editDelivery, giftId, {
        schedule: { date: '2026-04-15', sendNow: false },
      });
    });

    it('rejects immediate intent without a date', async function () {
      const { controller, buyerService } = createController();
      await assert.rejects(
        controller.editDelivery({ options, data: { gifts: [{ send_now: true }] } }),
        {
          errorType: 'ValidationError',
          property: 'delivery_date',
        },
      );
      sinon.assert.notCalled(buyerService.editDelivery);
    });

    it('returns not found for an invalid key, even when the body is invalid', async function () {
      const { controller, buyerService } = createController();
      await assert.rejects(
        controller.editDelivery({ options: { ...options, key: 'wrong' }, data: { gifts: [] } }),
        {
          code: 'GIFT_NOT_FOUND',
        },
      );
      sinon.assert.notCalled(buyerService.editDelivery);
    });
  });

  it('maps anonymous redemption reads to the module interface', async function () {
    const { controller, service } = createController();

    const result = await controller.getRedeemable({
      data: { token: 'gift-token' },
    });

    sinon.assert.calledOnceWithExactly(service.getRedeemable, {
      token: 'gift-token',
      memberStatus: null,
    });
    assert.equal(result.token, 'gift-token');
  });

  it('passes the authenticated member status to redemption reads', async function () {
    const { controller, service } = createController();

    await controller.getRedeemable({
      data: { token: 'gift-token' },
      options: {
        context: {
          member: {
            id: 'member_1',
            status: 'free',
          },
        },
      },
    });

    sinon.assert.calledOnceWithExactly(service.getRedeemable, {
      token: 'gift-token',
      memberStatus: 'free',
    });
  });

  it('maps authenticated redemption writes to the module interface', async function () {
    const { controller, service } = createController();

    const result = await controller.redeem({
      data: { token: 'gift-token' },
      options: {
        context: {
          member: {
            id: 'member_1',
            status: 'free',
          },
        },
      },
    });

    sinon.assert.calledOnceWithExactly(service.redeem, {
      token: 'gift-token',
      memberId: 'member_1',
    });
    assert.equal(result.token, 'gift-token');
  });

  it('requires member authentication for redemption writes', async function () {
    const { controller, service } = createController();

    await assert.rejects(
      () => controller.redeem({ data: { token: 'gift-token' } }),
      (err: any) => {
        assert.ok(err instanceof errors.UnauthorizedError);
        assert.equal(err.message, 'Member authentication required.');
        return true;
      },
    );
    sinon.assert.notCalled(service.redeem);
  });
});
