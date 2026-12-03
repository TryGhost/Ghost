import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ObjectId = require('bson-objectid').default;
const testUtils = require('../../utils');
const db = require('../../../core/server/data/db');

const VERSIONS = path.join(__dirname, '../../../core/server/data/migrations/versions');

function loadMigration(slug: string) {
  const [file] = fs
    .readdirSync(VERSIONS)
    .flatMap((version) =>
      fs
        .readdirSync(path.join(VERSIONS, version))
        .map((name) => path.join(VERSIONS, version, name)),
    )
    .filter((candidate) => candidate.endsWith(`-${slug}.ts`));
  assert.ok(file, `finds the ${slug} migration`);
  return require(file).default;
}

const migration = loadMigration('move-members-of-ended-gifts-to-free');

const run = (step: 'up' | 'down') =>
  db.knex.transaction((transacting: unknown) => migration[step]({ transacting }));

describe('Move members of ended gifts to free migration', function () {
  let paidTierId: string;

  beforeAll(async function () {
    await testUtils.startGhost();
  });

  beforeEach(async function () {
    await testUtils.teardownDb();
    await testUtils.setup('members')();
    const paidTier = await db.knex('products').where({ type: 'paid' }).first();
    paidTierId = paidTier.id;
  });

  async function addMember(name: string, status: string): Promise<string> {
    const id = ObjectId().toHexString();
    await db.knex('members').insert({
      id,
      uuid: crypto.randomUUID(),
      transient_id: crypto.randomUUID(),
      email: `${name}@example.com`,
      name,
      status,
      email_count: 0,
      email_opened_count: 0,
      enable_comment_notifications: true,
      email_disabled: false,
      created_at: new Date(),
    });
    return id;
  }

  async function addGift(memberId: string, status: string): Promise<void> {
    const id = ObjectId().toHexString();
    const now = new Date();
    await db.knex('gifts').insert({
      id,
      token: `token-${id}`,
      buyer_email: 'buyer@example.com',
      redeemer_member_id: memberId,
      tier_id: paidTierId,
      cadence: 'month',
      duration: 1,
      currency: 'usd',
      amount: 500,
      stripe_checkout_session_id: `cs_${id}`,
      stripe_payment_intent_id: `pi_${id}`,
      expires_at: now,
      status,
      purchased_at: now,
      redeemed_at: now,
    });
  }

  async function addTier(memberId: string): Promise<void> {
    await db.knex('members_products').insert({
      id: ObjectId().toHexString(),
      member_id: memberId,
      product_id: paidTierId,
      sort_order: 0,
    });
  }

  async function memberStatus(memberId: string): Promise<string> {
    const member = await db.knex('members').where({ id: memberId }).first();
    return member.status;
  }

  async function giftToFreeEvents(memberId: string): Promise<number> {
    const events = await db
      .knex('members_status_events')
      .where({ member_id: memberId, from_status: 'gift', to_status: 'free' });
    return events.length;
  }

  it('moves a member whose gift was consumed or refunded to free, once', async function () {
    const consumed = await addMember('gift-consumed', 'gift');
    await addGift(consumed, 'consumed');
    const refunded = await addMember('gift-refunded', 'gift');
    await addGift(refunded, 'refunded');

    await run('up');
    await run('up');

    for (const memberId of [consumed, refunded]) {
      assert.equal(await memberStatus(memberId), 'free');
      assert.equal(await giftToFreeEvents(memberId), 1);
    }
  });

  it('leaves a member whose gift is still running', async function () {
    const memberId = await addMember('gift-running', 'gift');
    await addGift(memberId, 'redeemed');
    await addTier(memberId);

    await run('up');

    assert.equal(await memberStatus(memberId), 'gift');
    assert.equal(await giftToFreeEvents(memberId), 0);
  });

  it('leaves a member who redeemed a new gift after an earlier one ended', async function () {
    const memberId = await addMember('gift-again', 'gift');
    await addGift(memberId, 'consumed');
    await addGift(memberId, 'redeemed');
    await addTier(memberId);

    await run('up');

    assert.equal(await memberStatus(memberId), 'gift');
  });

  it('leaves a member of an ended gift who still has a tier', async function () {
    const memberId = await addMember('gift-ended-with-tier', 'gift');
    await addGift(memberId, 'consumed');
    await addTier(memberId);

    await run('up');

    assert.equal(await memberStatus(memberId), 'gift');
    assert.equal(await giftToFreeEvents(memberId), 0);
  });

  it('leaves a member of an ended gift who has an active subscription', async function () {
    const subscription = await db
      .knex('members_stripe_customers_subscriptions')
      .join(
        'members_stripe_customers',
        'members_stripe_customers.customer_id',
        'members_stripe_customers_subscriptions.customer_id',
      )
      .where('members_stripe_customers_subscriptions.status', 'active')
      .first('members_stripe_customers.member_id');
    assert.ok(subscription, 'the fixtures have a member with an active subscription');
    const memberId: string = subscription.member_id;
    await db.knex('members').where({ id: memberId }).update({ status: 'gift' });
    await db.knex('members_products').where({ member_id: memberId }).del();
    await addGift(memberId, 'consumed');

    await run('up');

    assert.equal(await memberStatus(memberId), 'gift');
    assert.equal(await giftToFreeEvents(memberId), 0);
  });

  it('leaves members of ended gifts who already left the gift status', async function () {
    const free = await addMember('gift-ended-free', 'free');
    await addGift(free, 'consumed');
    const paid = await addMember('gift-ended-paid', 'paid');
    await addGift(paid, 'consumed');
    await addTier(paid);

    await run('up');

    assert.equal(await memberStatus(free), 'free');
    assert.equal(await memberStatus(paid), 'paid');
    assert.equal(await giftToFreeEvents(free), 0);
  });

  it('keeps the members free when rolled back', async function () {
    const memberId = await addMember('gift-consumed', 'gift');
    await addGift(memberId, 'consumed');

    await run('up');
    await run('down');

    assert.equal(await memberStatus(memberId), 'free');
  });
});
