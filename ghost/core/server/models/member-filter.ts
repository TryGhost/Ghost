import { defineRelations } from '../lib/filters';
import { METAFIELDS_RELATION } from '../services/members-metafields/members-resource';

export const memberFilterRelations = {
  metafields: METAFIELDS_RELATION,
  ...defineRelations({
    labels: {
      tableName: 'labels',
      type: 'manyToMany',
      joinTable: 'members_labels',
      joinFrom: 'member_id',
      joinTo: 'label_id',
    },
    products: {
      tableName: 'products',
      type: 'manyToMany',
      joinTable: 'members_products',
      joinFrom: 'member_id',
      joinTo: 'product_id',
    },
    newsletters: {
      tableName: 'newsletters',
      type: 'manyToMany',
      joinTable: 'members_newsletters',
      joinFrom: 'member_id',
      joinTo: 'newsletter_id',
    },
    subscriptions: {
      tableName: 'members_stripe_customers_subscriptions',
      tableNameAs: 'subscriptions',
      type: 'manyToMany',
      joinTable: 'members_current_subscription',
      joinFrom: 'member_id',
      joinTo: 'subscription_id',
      joinToForeign: 'id',
    },
    signups: {
      tableName: 'members_created_events',
      tableNameAs: 'signups',
      type: 'oneToOne',
      joinFrom: 'member_id',
    },
    conversions: {
      tableName: 'members_subscription_created_events',
      tableNameAs: 'conversions',
      type: 'oneToOne',
      joinFrom: 'member_id',
    },
    clicked_links: {
      tableName: 'redirects',
      tableNameAs: 'clicked_links',
      type: 'manyToMany',
      joinTable: 'members_click_events',
      joinFrom: 'member_id',
      joinTo: 'redirect_id',
    },
    emails: {
      tableName: 'emails',
      tableNameAs: 'emails',
      type: 'manyToMany',
      joinTable: 'email_recipients',
      joinFrom: 'member_id',
      joinTo: 'email_id',
    },
    feedback: {
      tableName: 'members_feedback',
      tableNameAs: 'feedback',
      type: 'oneToOne',
      joinFrom: 'member_id',
    },
    offer_redemptions: {
      tableName: 'offer_redemptions',
      type: 'oneToOne',
      joinFrom: 'member_id',
    },
    active_stripe_customers_count: {
      type: 'aggregate',
      aggregate: {
        fn: 'countDistinct',
        column: 'members_stripe_customers_subscriptions.customer_id',
      },
      tableName: 'members_stripe_customers',
      joinFrom: 'member_id',
      joins: [
        {
          tableName: 'members_stripe_customers_subscriptions',
          from: 'customer_id',
          to: 'customer_id',
        },
      ],
      wheres: {
        'members_stripe_customers_subscriptions.status': 'active',
        'members_stripe_customers_subscriptions.cancel_at_period_end': false,
      },
    },
  }),
};
