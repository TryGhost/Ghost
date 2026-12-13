import type { EditDeliveryInput } from '../../../../core/server/services/gifts/gift-delivery-input-schema';
import assert from 'node:assert/strict';
import sinon from 'sinon';
import { SendGiftDeliveryEvent } from '../../../../core/server/services/gifts/events/send-gift-delivery-event';

const DomainEvents = require('@tryghost/domain-events');
const MailgunClient = require('../../../../core/server/lib/mailgun/mailgun-client');
const models = require('../../../../core/server/models');
const gifts = require('../../../../core/server/services/gifts');
const { signGiftManageKey } = require('../../../../core/server/services/gifts/gift-manage-link');
const settingsHelpers = require('../../../../core/server/services/settings-helpers');
const { agentProvider, fixtureManager, mockManager } = require('../../../utils/e2e-framework');

describe('Gift delivery processing', function () {
  let paidTierId: string;
  let deliverySend: sinon.SinonStub;
  let giftSequence = 0;

  beforeAll(async function () {
    await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('newsletters', 'members:newsletters');

    const paidTier = await models.Product.findOne({ type: 'paid' }, { require: true });
    paidTierId = paidTier.id;
  });

  beforeEach(function () {
    sinon.stub(MailgunClient.prototype, 'isConfigured').returns(true);
    deliverySend = sinon.stub(MailgunClient.prototype, 'send').resolves({ id: '<provider-123>' });
  });

  afterEach(async function () {
    await DomainEvents.allSettled();
    await models.GiftDelivery.query().del();
    await models.Gift.query().del();
    mockManager.restore();
    sinon.restore();
  });

  async function createPendingEmailGift({
    purchasedAt,
    scheduledAt = null,
  }: {
    purchasedAt?: Date;
    scheduledAt?: Date | null;
  } = {}) {
    giftSequence += 1;
    const now = new Date();

    const gift = await models.Gift.add({
      token: `delivery-processing-token-${giftSequence}`,
      buyer_email: `buyer-${giftSequence}@example.com`,
      buyer_member_id: null,
      buyer_name: 'Gift Buyer',
      recipient_name: 'Gift Recipient',
      personal_message: 'Enjoy your gift!',
      redeemer_member_id: null,
      tier_id: paidTierId,
      cadence: 'year',
      duration: 1,
      currency: 'usd',
      amount: 5000,
      stripe_checkout_session_id: `cs_delivery_processing_${giftSequence}`,
      stripe_payment_intent_id: `pi_delivery_processing_${giftSequence}`,
      consumes_at: null,
      expires_at: new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000),
      status: 'purchased',
      purchased_at: purchasedAt ?? now,
      redeemed_at: null,
      consumed_at: null,
      expired_at: null,
      refunded_at: null,
      consumes_soon_reminder_sent_at: null,
    });
    const delivery = await models.GiftDelivery.add({
      gift_id: gift.id,
      recipient_email: `recipient-${giftSequence}@example.com`,
      status: 'pending',
      scheduled_at: scheduledAt,
      started_at: null,
      email_sent_at: null,
      email_provider_message_id: null,
      outcome: 'unknown',
      outcome_at: null,
      outcome_error: null,
    });

    return { gift, delivery };
  }

  it('claims, sends, and marks only the requested delivery as sent', async function () {
    const requested = await createPendingEmailGift();
    const untouched = await createPendingEmailGift();

    DomainEvents.dispatch(SendGiftDeliveryEvent.create({ deliveryId: requested.delivery.id }));
    await DomainEvents.allSettled();

    sinon.assert.calledOnce(deliverySend);
    assert.deepEqual(deliverySend.firstCall.args[1], {
      [requested.delivery.get('recipient_email')]: {},
    });

    const requestedReloaded = await models.GiftDelivery.findOne(
      { gift_id: requested.gift.id },
      { require: true },
    );
    assert.equal(requestedReloaded.get('status'), 'sent');
    assert.equal(requestedReloaded.get('started_at'), null);
    assert.ok(requestedReloaded.get('email_sent_at'));

    const untouchedReloaded = await models.GiftDelivery.findOne(
      { gift_id: untouched.gift.id },
      { require: true },
    );
    assert.equal(untouchedReloaded.get('status'), 'pending');
    assert.equal(untouchedReloaded.get('started_at'), null);
  });

  it('keeps acceptance details on a delivery cancelled while its email was in flight', async function () {
    const { gift, delivery } = await createPendingEmailGift();
    deliverySend.callsFake(async () => {
      // e.g. the gift is redeemed via the shared link before the email is accepted
      await models.GiftDelivery.query()
        .where({ id: delivery.id })
        .update({ status: 'cancelled', started_at: null });
      return { id: '<provider-123>' };
    });

    DomainEvents.dispatch(SendGiftDeliveryEvent.create({ deliveryId: delivery.id }));
    await DomainEvents.allSettled();

    sinon.assert.calledOnce(deliverySend);
    const reloaded = await models.GiftDelivery.findOne({ gift_id: gift.id }, { require: true });
    assert.equal(reloaded.get('status'), 'cancelled');
    assert.equal(reloaded.get('email_provider_message_id'), 'provider-123');
    assert.ok(reloaded.get('email_sent_at'));
  });

  it('confirms to the buyer after a scheduled gift is sent', async function () {
    const emailMockReceiver = mockManager.mockMail();
    const now = Date.now();
    const { delivery } = await createPendingEmailGift({
      purchasedAt: new Date(now - 2 * 60 * 60 * 1000),
      scheduledAt: new Date(now - 60 * 60 * 1000),
    });

    DomainEvents.dispatch(SendGiftDeliveryEvent.create({ deliveryId: delivery.id }));
    await DomainEvents.allSettled();

    sinon.assert.calledOnce(deliverySend);
    emailMockReceiver.assertSentEmailCount(1);
    assert.equal(emailMockReceiver.getSentEmail(0).subject, 'Your gift has been sent');
  });

  it('sends a gift straight away at checkout without a second email to the buyer', async function () {
    const emailMockReceiver = mockManager.mockMail();
    const { gift } = await createPendingEmailGift();

    await gifts.deliveryService.dispatchForGift({ giftId: gift.id });
    await DomainEvents.allSettled();

    sinon.assert.calledOnce(deliverySend);
    emailMockReceiver.assertSentEmailCount(0);
  });

  describe('when the buyer changes a scheduled delivery', function () {
    const DAY_MS = 24 * 60 * 60 * 1000;

    // The buyer's page, through the services Ghost wires up: only the mail is stubbed.
    async function createScheduledGift() {
      const { gift } = await createPendingEmailGift({
        purchasedAt: new Date(Date.now() - DAY_MS),
        scheduledAt: new Date(Date.now() + 5 * DAY_MS),
      });
      const options = {
        gift_id: gift.id,
        key: signGiftManageKey(gift.id, settingsHelpers.getMembersValidationKey()),
      };
      const read = () => gifts.controller.getDelivery({ options });
      const save = (changes: EditDeliveryInput) =>
        gifts.controller.editDelivery({ options, data: { gifts: [changes] } });

      return { read, save };
    }

    it('sends it now when today is picked, and tells the buyer where it went', async function () {
      const emailMockReceiver = mockManager.mockMail();
      const { read, save } = await createScheduledGift();
      const { today } = await read();

      const saved = await save({
        recipient_email: 'corrected@example.com',
        delivery_date: today,
        send_now: true,
      });
      assert.ok(['sending', 'sent'].includes(saved.state), saved.state);
      // The claim window runs from the day it is sent: the end of that day, 365 days on.
      assert.equal(
        saved.expires_at,
        new Date(Date.parse(`${today}T00:00:00.000Z`) + 366 * DAY_MS - 1000).toISOString(),
      );
      await DomainEvents.allSettled();

      sinon.assert.calledOnce(deliverySend);
      assert.deepEqual(deliverySend.firstCall.args[1], { 'corrected@example.com': {} });
      assert.equal((await read()).state, 'sent');

      emailMockReceiver.assertSentEmailCount(1);
      const confirmation = emailMockReceiver.getSentEmail(0);
      assert.equal(confirmation.subject, 'Your gift has been sent');
      assert.match(confirmation.to, /^buyer-\d+@example\.com$/);
      assert.match(confirmation.html, /corrected@example\.com/);
      assert.match(confirmation.text, /corrected@example\.com/);
    });

    const laterChanges = [
      { name: 'the address', getChanges: () => ({ recipient_email: 'corrected@example.com' }) },
      {
        name: 'the day to a later one',
        getChanges: () => ({
          delivery_date: new Date(Date.now() + 10 * DAY_MS).toISOString().slice(0, 10),
        }),
      },
    ];

    for (const { name, getChanges } of laterChanges) {
      it(`emails nobody when only changing ${name}`, async function () {
        const emailMockReceiver = mockManager.mockMail();
        const { save } = await createScheduledGift();

        const saved = await save(getChanges());
        await DomainEvents.allSettled();

        assert.equal(saved.state, 'scheduled');
        sinon.assert.notCalled(deliverySend);
        emailMockReceiver.assertSentEmailCount(0);
      });
    }
  });
});
