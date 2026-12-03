import { defineRelations } from '../../core/server/lib/filters';

export function manyToMany() {
  defineRelations({
    labels: {
      tableName: 'labels',
      type: 'manyToMany',
      // @ts-expect-error A join table must be a table of the schema.
      joinTable: 'members_lables',
      joinFrom: 'member_id',
      joinTo: 'label_id',
    },
  });

  defineRelations({
    // @ts-expect-error A many-to-many relation needs its join table.
    labels: {
      tableName: 'labels',
      type: 'manyToMany',
      joinFrom: 'member_id',
      joinTo: 'label_id',
    },
  });

  defineRelations({
    subscriptions: {
      tableName: 'members_stripe_customers_subscriptions',
      type: 'manyToMany',
      joinTable: 'members_current_subscription',
      joinFrom: 'member_id',
      joinTo: 'subscription_id',
      // @ts-expect-error A foreign key must be a column of the related table.
      joinToForeign: 'subscriptionid',
    },
  });
}

export function oneToOne() {
  defineRelations({
    signups: {
      tableName: 'members_created_events',
      type: 'oneToOne',
      // @ts-expect-error A one-to-one join key must be a column of the related table.
      joinFrom: 'members_id',
    },
  });
}

export function aggregate() {
  defineRelations({
    paid_customers: {
      type: 'aggregate',
      aggregate: { fn: 'countDistinct', column: 'members_stripe_customers.customer_id' },
      tableName: 'members_stripe_customers',
      joinFrom: 'member_id',
      joins: [
        {
          tableName: 'members_stripe_customers_subscriptions',
          from: 'customer_id',
          // @ts-expect-error A join's `to` must be a column of the table it joins onto.
          to: 'status',
        },
      ],
    },
  });

  defineRelations({
    labelled: {
      type: 'aggregate',
      aggregate: { fn: 'count', column: 'members_labels.id' },
      tableName: 'members',
      joinFrom: 'id',
      joins: [
        {
          tableName: 'members_labels',
          // @ts-expect-error A join's `from` must be a column of its own table.
          from: 'product_id',
          to: 'id',
        },
        { tableName: 'members_products', from: 'member_id', to: 'member_id' },
      ],
    },
  });

  defineRelations({
    paid_customers: {
      type: 'aggregate',
      aggregate: { fn: 'countDistinct', column: 'members_stripe_customers.customer_id' },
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
        // @ts-expect-error A condition must name a column of the aggregate's tables.
        'members_stripe_customers_subscriptions.statsu': 'active',
      },
    },
  });
}
