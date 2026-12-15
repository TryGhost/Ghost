import assert from 'node:assert/strict';
import CleanGiftsJob from '../../../../core/server/services/gifts/jobs/clean-gifts-job';
import CleanExpiredCompedJob from '../../../../core/server/services/members/jobs/clean-expired-comped-job';

const moment = require('moment');
const ObjectId = require('bson-objectid').default;
const models = require('../../../../core/server/models');
const db = require('../../../../core/server/data/db');
const { agentProvider, fixtureManager } = require('../../../utils/e2e-framework');
const { getInstance: getJobsService } = require('../../../../core/server/services/jobs-service');

async function waitFor(
  check: () => Promise<boolean>,
  { timeoutMs = 5000, intervalMs = 25 } = {},
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) {
      return true;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, intervalMs);
    });
  }
  return false;
}

function daysAgo(days: number): string {
  return moment.utc().subtract(days, 'days').format('YYYY-MM-DD HH:mm:ss');
}

// A gift's tier is attached with an expiry equal to the gift's end date. Two
// nightly jobs run once it passes, each at its own random time, so either can
// come first: clean-expired-comped, which removes expired tiers, and
// clean-gifts, which ends the gift.
describe('Gift consumption: order of the nightly cleanup jobs', function () {
  let paidTierId: string;
  let gifts: any;
  const memberIds: string[] = [];

  beforeAll(async function () {
    await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('newsletters', 'members:newsletters');

    const paidTier = await models.Product.findOne({ type: 'paid' }, { require: true });
    paidTierId = paidTier.id;
    gifts = require('../../../../core/server/services/gifts');
  });

  afterEach(async function () {
    await models.Gift.query().del();
  });

  afterAll(async function () {
    await db.knex('members_products').whereIn('member_id', memberIds).del();
    await db.knex('members_status_events').whereIn('member_id', memberIds).del();
    await db.knex('members_product_events').whereIn('member_id', memberIds).del();
    await db.knex('members').whereIn('id', memberIds).del();
  });

  // Redeems a one-month gift through the gift service, then moves its end
  // date two days into the past, as if the month had gone by.
  async function redeemGiftThatHasEnded(
    name: string,
  ): Promise<{ memberId: string; token: string }> {
    const member = await models.Member.add({
      email: `${name}@example.com`,
      name,
      status: 'free',
      email_disabled: false,
    });
    memberIds.push(member.id);
    const token = `job-order-${name}`;

    await models.Gift.add({
      token,
      buyer_email: 'buyer@example.com',
      buyer_member_id: null,
      buyer_name: 'Gift Buyer',
      recipient_name: null,
      personal_message: null,
      redeemer_member_id: null,
      tier_id: paidTierId,
      cadence: 'month',
      duration: 1,
      currency: 'usd',
      amount: 500,
      stripe_checkout_session_id: `cs_${token}`,
      stripe_payment_intent_id: `pi_${token}`,
      consumes_at: null,
      expires_at: moment.utc().add(365, 'days').toDate(),
      status: 'purchased',
      purchased_at: new Date(),
      redeemed_at: null,
      consumed_at: null,
      expired_at: null,
      refunded_at: null,
      consumes_soon_reminder_sent_at: null,
    });

    await gifts.service.redeem({ token, memberId: member.id });
    assert.equal(
      await memberStatus(member.id),
      'gift',
      'redeeming puts the member in the gift status',
    );

    await db
      .knex('gifts')
      .where({ token })
      .update({ consumes_at: daysAgo(2) });
    await db
      .knex('members_products')
      .where({ member_id: member.id })
      .update({ expiry_at: daysAgo(2) });

    return { memberId: member.id, token };
  }

  // Runs clean-expired-comped and waits for it to finish. The job does all of
  // its work in one transaction, so once an expired comped member it handled
  // in the same run is free, every other member has been dealt with too.
  async function runCleanExpiredComped(name: string) {
    const comped = await models.Member.add({
      email: `${name}-comped@example.com`,
      name: `${name}-comped`,
      status: 'comped',
      email_disabled: false,
    });
    memberIds.push(comped.id);
    await db.knex('members_products').insert({
      id: ObjectId().toHexString(),
      member_id: comped.id,
      product_id: paidTierId,
      sort_order: 0,
      expiry_at: daysAgo(2),
    });

    await getJobsService().dispatch(new CleanExpiredCompedJob());

    const finished = await waitFor(async () => (await memberStatus(comped.id)) === 'free');
    assert.ok(finished, 'clean-expired-comped handles the expired comped member');
  }

  // The gift and its member are updated in one transaction, so the member has
  // been dealt with by the time the gift reads as consumed.
  async function runCleanGifts(token: string) {
    await getJobsService().dispatch(new CleanGiftsJob());

    const consumed = await waitFor(async () => {
      const gift = await db.knex('gifts').where({ token }).first();
      return gift.status === 'consumed';
    });
    assert.ok(consumed, 'clean-gifts marks the gift consumed');
  }

  async function memberStatus(memberId: string): Promise<string> {
    const row = await db.knex('members').where({ id: memberId }).first();
    return row.status;
  }

  async function tierCount(memberId: string): Promise<number> {
    const rows = await db.knex('members_products').where({ member_id: memberId });
    return rows.length;
  }

  async function giftToFreeEventCount(memberId: string): Promise<number> {
    const rows = await db
      .knex('members_status_events')
      .where({ member_id: memberId, from_status: 'gift', to_status: 'free' });
    return rows.length;
  }

  it('moves the member to free when clean-gifts runs first', async function () {
    const { memberId, token } = await redeemGiftThatHasEnded('gift-job-first');

    await runCleanGifts(token);

    assert.equal(await memberStatus(memberId), 'free');
    assert.equal(await tierCount(memberId), 0);
    assert.equal(await giftToFreeEventCount(memberId), 1);
  });

  it('moves the member to free when clean-expired-comped runs first', async function () {
    const { memberId, token } = await redeemGiftThatHasEnded('comped-job-first');

    await runCleanExpiredComped('comped-job-first');

    assert.equal(await memberStatus(memberId), 'gift', 'the gift has not been ended yet');
    assert.equal(await tierCount(memberId), 1, 'the tier is left for clean-gifts to remove');

    await runCleanGifts(token);

    assert.equal(await memberStatus(memberId), 'free');
    assert.equal(await tierCount(memberId), 0);
    assert.equal(await giftToFreeEventCount(memberId), 1);
  });

  it('moves the member to free when their tier is already gone', async function () {
    const { memberId, token } = await redeemGiftThatHasEnded('tier-already-gone');
    await db.knex('members_products').where({ member_id: memberId }).del();

    await runCleanGifts(token);

    assert.equal(await memberStatus(memberId), 'free');
    assert.equal(await giftToFreeEventCount(memberId), 1);
  });

  it('moves the member to free when a gift is refunded and their tier is already gone', async function () {
    const { memberId, token } = await redeemGiftThatHasEnded('refund-tier-already-gone');
    await db.knex('members_products').where({ member_id: memberId }).del();

    await gifts.service.handlePaymentRefund({ paymentIntentId: `pi_${token}` });

    const gift = await db.knex('gifts').where({ token }).first();
    assert.equal(gift.status, 'refunded');
    assert.equal(await memberStatus(memberId), 'free');
    assert.equal(await giftToFreeEventCount(memberId), 1);
  });
});
