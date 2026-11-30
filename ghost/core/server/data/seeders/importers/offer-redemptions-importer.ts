import { faker } from '@faker-js/faker';
import errors from '@tryghost/errors';
import { TableImporter } from './table-importer';
import { randomDateBetween } from '../utils/random';
import { fromDatabaseDate, toDatabaseDate, type DatabaseDate } from '../../../lib/db-types/date';
import type { Knex } from 'knex';

type Offer = {
  id: string;
  product_id: string | null;
  interval: string;
  created_at: DatabaseDate;
};

type StripeProduct = {
  product_id: string | null;
  stripe_product_id: string;
};

type MembersStripeCustomer = {
  customer_id: string;
  member_id: string;
};

type Subscription = {
  id: string;
  customer_id: string;
  plan_id: string;
  plan_interval: string;
  created_at: DatabaseDate;
  current_period_end: DatabaseDate;
};

type SubscriptionState = {
  memberId: string;
  subscriptionId: string;
  subscriptionCreatedAt: Date;
  redemptionEndAt: Date;
  availableOffers: Offer[];
  lastRedeemedAt: Date | null;
};

type OfferRedemption = {
  id: string;
  offer_id: string;
  member_id: string;
  subscription_id: string;
  created_at: string;
};

class OfferRedemptionsImporter extends TableImporter<OfferRedemption> {
  static table = 'offer_redemptions';
  static dependencies = [
    'offers',
    'members_stripe_customers',
    'members_stripe_customers_subscriptions',
    'stripe_products',
  ];
  defaultQuantity = 0;

  declare subscriptionPool: SubscriptionState[];

  constructor(knex: Knex, transaction: Knex.Transaction) {
    super(OfferRedemptionsImporter.table, knex, transaction);
  }

  async import(quantity = this.defaultQuantity): Promise<void> {
    if (!quantity) {
      return;
    }

    const [offers, stripeProducts, membersStripeCustomers, subscriptions]: [
      Offer[],
      StripeProduct[],
      MembersStripeCustomer[],
      Subscription[],
    ] = await Promise.all([
      this.transaction.select('id', 'product_id', 'interval', 'created_at').from('offers'),
      this.transaction.select('product_id', 'stripe_product_id').from('stripe_products'),
      this.transaction.select('customer_id', 'member_id').from('members_stripe_customers'),
      this.transaction
        .select('id', 'customer_id', 'plan_id', 'plan_interval', 'created_at', 'current_period_end')
        .from('members_stripe_customers_subscriptions'),
    ]);

    const productIdByStripeProductId = new Map(
      stripeProducts.map((stripeProduct) => [
        stripeProduct.stripe_product_id,
        stripeProduct.product_id,
      ]),
    );
    const memberIdByCustomerId = new Map(
      membersStripeCustomers.map((customer) => [customer.customer_id, customer.member_id]),
    );
    const offersByProductAndInterval = new Map<string, Offer[]>();

    for (const offer of offers) {
      const key = `${offer.product_id || 'all'}:${offer.interval}`;
      const groupedOffers = offersByProductAndInterval.get(key) || [];
      groupedOffers.push(offer);
      offersByProductAndInterval.set(key, groupedOffers);
    }

    this.subscriptionPool = [];
    let capacity = 0;

    for (const subscription of subscriptions) {
      const memberId = memberIdByCustomerId.get(subscription.customer_id);
      const productId = productIdByStripeProductId.get(subscription.plan_id);
      const matchingOffers = [
        ...(offersByProductAndInterval.get(`${productId}:${subscription.plan_interval}`) || []),
        ...(offersByProductAndInterval.get(`all:${subscription.plan_interval}`) || []),
      ];

      if (!memberId || matchingOffers.length === 0) {
        continue;
      }

      this.subscriptionPool.push({
        memberId,
        subscriptionId: subscription.id,
        subscriptionCreatedAt: fromDatabaseDate(subscription.created_at),
        redemptionEndAt: this.getRedemptionEndDate(subscription.current_period_end),
        availableOffers: [...matchingOffers],
        lastRedeemedAt: null,
      });
      capacity += matchingOffers.length;
    }

    if (this.subscriptionPool.length === 0) {
      throw new errors.IncorrectUsageError({
        message: 'Cannot generate offer redemptions because no subscriptions have matching offers.',
      });
    }

    if (quantity > capacity) {
      throw new errors.IncorrectUsageError({
        message: `Cannot generate ${quantity} offer redemptions with the current data set. Maximum unique subscription and offer combinations available: ${capacity}. Increase the offer or subscription quantities.`,
      });
    }

    await super.import(quantity);
  }

  getRedemptionEndDate(currentPeriodEnd: DatabaseDate | null): Date {
    const now = new Date();
    const endDate = currentPeriodEnd ? fromDatabaseDate(currentPeriodEnd) : now;

    return endDate > now ? now : endDate;
  }

  getCreatedAt(subscriptionState: SubscriptionState, offer: Offer): string {
    const candidateEarliest = new Date(
      Math.max(
        subscriptionState.subscriptionCreatedAt.valueOf(),
        fromDatabaseDate(offer.created_at).valueOf(),
        subscriptionState.lastRedeemedAt ? subscriptionState.lastRedeemedAt.valueOf() + 1000 : 0,
      ),
    );
    const earliest = new Date(
      Math.min(candidateEarliest.valueOf(), subscriptionState.redemptionEndAt.valueOf()),
    );
    const createdAt = randomDateBetween(earliest, subscriptionState.redemptionEndAt);

    subscriptionState.lastRedeemedAt = createdAt;

    return toDatabaseDate(createdAt);
  }

  generate(): OfferRedemption {
    const subscriptionIndex = faker.number.int({
      min: 0,
      max: this.subscriptionPool.length - 1,
    });
    const subscriptionState = this.subscriptionPool[subscriptionIndex];
    const offerIndex = faker.number.int({
      min: 0,
      max: subscriptionState.availableOffers.length - 1,
    });
    const [offer] = subscriptionState.availableOffers.splice(offerIndex, 1);

    if (subscriptionState.availableOffers.length === 0) {
      this.subscriptionPool[subscriptionIndex] =
        this.subscriptionPool[this.subscriptionPool.length - 1];
      this.subscriptionPool.pop();
    }

    return {
      id: this.fastFakeObjectId(),
      offer_id: offer.id,
      member_id: subscriptionState.memberId,
      subscription_id: subscriptionState.subscriptionId,
      created_at: this.getCreatedAt(subscriptionState, offer),
    };
  }
}

module.exports = OfferRedemptionsImporter;
