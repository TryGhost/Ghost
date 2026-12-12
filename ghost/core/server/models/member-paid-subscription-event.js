const errors = require('@tryghost/errors');
const ghostBookshelf = require('./base');
const { joinsFor } = require('../lib/filters');
const { relations: schemaRelations } = require('../data/schema/relations');

const MemberPaidSubscriptionEvent = ghostBookshelf.Model.extend(
  {
    tableName: 'members_paid_subscription_events',

    member() {
      return this.belongsTo('Member', 'member_id', 'id');
    },

    stripeSubscription() {
      return this.belongsTo('StripeCustomerSubscription', 'subscription_id', 'id');
    },

    subscriptionCreatedEvent() {
      return this.belongsTo('SubscriptionCreatedEvent', 'subscription_id', 'subscription_id');
    },

    customQuery(qb, options) {
      if (options.aggregateMRRDeltas) {
        if (options.limit || options.filter) {
          throw new errors.IncorrectUsageError({
            message: 'aggregateMRRDeltas does not work when passed a filter or limit',
          });
        }
        const knex = ghostBookshelf.knex;
        return qb
          .clear('select')
          .select(knex.raw('DATE(created_at) as date'))
          .select(knex.raw('SUM(mrr_delta) as mrr_delta'))
          .select('currency')
          .groupByRaw('currency, DATE(created_at)')
          .orderByRaw('DATE(created_at)');
      }
    },

    filterRelations() {
      return joinsFor(schemaRelations.members_paid_subscription_events, [
        'subscriptionCreatedEvent',
      ]);
    },
  },
  {
    permittedOptions(methodName) {
      const options = ghostBookshelf.Model.permittedOptions.call(this, methodName);

      if (methodName === 'findAll') {
        return options.concat('aggregateMRRDeltas');
      }

      return options;
    },
    async edit() {
      throw new errors.IncorrectUsageError({ message: 'Cannot edit MemberPaidSubscriptionEvent' });
    },

    async destroy() {
      throw new errors.IncorrectUsageError({
        message: 'Cannot destroy MemberPaidSubscriptionEvent',
      });
    },
  },
);

const MemberPaidSubscriptionEvents = ghostBookshelf.Collection.extend({
  model: MemberPaidSubscriptionEvent,
});

module.exports = {
  MemberPaidSubscriptionEvent: ghostBookshelf.model(
    'MemberPaidSubscriptionEvent',
    MemberPaidSubscriptionEvent,
  ),
  MemberPaidSubscriptionEvents: ghostBookshelf.collection(
    'MemberPaidSubscriptionEvents',
    MemberPaidSubscriptionEvents,
  ),
};
