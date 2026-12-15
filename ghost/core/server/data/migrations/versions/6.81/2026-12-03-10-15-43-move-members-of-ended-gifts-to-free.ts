import logging from '@tryghost/logging';
import ObjectId from 'bson-objectid';
import type { Knex } from 'knex';
import { createTransactionalMigration } from '../../utils';

const BATCH_SIZE = 500;
// The subscription statuses that give a member access to a tier
const ACTIVE_SUBSCRIPTION_STATUSES = ['active', 'trialing', 'unpaid', 'past_due'];

// A member in the gift status whose gift is still running has a gift in the
// redeemed status. These members have none, no tier and no active
// subscription, so nothing is left to give them paid access.
// Starts from gifts, which is small, to not scan members by status.
function membersLeftInGiftStatus(knex: Knex): Promise<{ id: string }[]> {
  return knex('members')
    .whereIn('members.id', function () {
      this.select('redeemer_member_id')
        .from('gifts')
        .whereNotNull('redeemer_member_id')
        .whereNot('status', 'redeemed');
    })
    .where('members.status', 'gift')
    .whereNotExists(function () {
      this.select(knex.raw('1'))
        .from('gifts')
        .whereRaw('gifts.redeemer_member_id = members.id')
        .where('gifts.status', 'redeemed');
    })
    .whereNotExists(function () {
      this.select(knex.raw('1'))
        .from('members_products')
        .whereRaw('members_products.member_id = members.id');
    })
    .whereNotExists(function () {
      this.select(knex.raw('1'))
        .from('members_stripe_customers')
        .join(
          'members_stripe_customers_subscriptions',
          'members_stripe_customers_subscriptions.customer_id',
          'members_stripe_customers.customer_id',
        )
        .whereRaw('members_stripe_customers.member_id = members.id')
        .whereIn('members_stripe_customers_subscriptions.status', ACTIVE_SUBSCRIPTION_STATUSES);
    })
    .select('members.id');
}

// A gift could end without its member leaving the gift status: the
// member's tier was removed first, and ending the gift then had no tier change
// to derive the new status from. Those members kept paid access and could not
// start a paid subscription. This moves them to free, as ending the gift
// should have.
export default createTransactionalMigration(
  async function up(knex) {
    const members = await membersLeftInGiftStatus(knex);

    if (!members.length) {
      logging.info(
        'Skipping moving members of ended gifts to free - none are left in the gift status',
      );
      return;
    }

    const now = new Date();
    const memberIds = members.map((member) => member.id);

    await knex('members').whereIn('id', memberIds).update({ status: 'free', updated_at: now });
    await knex.batchInsert(
      'members_status_events',
      memberIds.map((memberId) => ({
        id: new ObjectId().toHexString(),
        member_id: memberId,
        from_status: 'gift',
        to_status: 'free',
        created_at: now,
      })),
      BATCH_SIZE,
    );

    logging.info(`Moved ${memberIds.length} member(s) of ended gifts from the gift status to free`);
  },
  // The gifts of these members have ended, so the gift status was wrong
  // before this migration ran and is not restored
  async function down() {
    logging.warn('Skipping rollback of moving members of ended gifts to free - nothing to restore');
  },
);
