import { mapKeyValues } from '@tryghost/mongo-utils';
import { type Step, alias, aliasWith, defineRelations, describeFilter } from '../lib/filters';
import { METAFIELDS_RELATION } from '../services/members-metafields/members-resource';
import { createMetafieldsFilterTransformer } from '../services/members-metafields/metafields/filter';
import { segmentStep } from '../services/segments/expansion';

// `subscribed` isn't a column. `subscribed:true` selects members subscribed to an active
// newsletter, and `subscribed:false` selects members subscribed to none.
const subscribedAsNewsletterStatus: Step<{ readonly subscribed: 'newsletters.status' }> =
  mapKeyValues({
    key: { from: 'subscribed', to: 'newsletters.status' },
    values: [
      { from: true, to: 'active' },
      { from: false, to: { $ne: 'active' } },
    ],
  });

// `opened_emails.post_id` names the post of an email a member opened: the email's post, on a
// recipient row that was opened. mongo-knex can't compare a joined column with null, so the
// condition is written as `opened_at:>=0`, which selects the same rows as `opened_at:-null`.
const openedEmailsPost: Step<{
  readonly 'opened_emails.post_id': 'emails.post_id' | 'email_recipients.opened_at';
}> = aliasWith({
  key: 'opened_emails.post_id',
  replacement: 'emails.post_id',
  condition: 'email_recipients.opened_at:>=0',
});

// Members filter keys that stand for a relation's column or an aggregate, as filterRelations()
// names them.
const relationKeys = alias({
  label: 'labels.slug',
  labels: 'labels.slug',
  product: 'products.slug',
  products: 'products.slug',
  tier: 'products.slug',
  tiers: 'products.slug',
  tier_id: 'products.id',
  newsletters: 'newsletters.slug',
  signup: 'signups.attribution_id',
  conversion: 'conversions.attribution_id',
  offer_redemptions: 'offer_redemptions.offer_id',
  'count.active_stripe_customers': 'active_stripe_customers_count',
});

const relations = {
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

export const memberFilter = describeFilter('members', relations, [
  segmentStep,
  subscribedAsNewsletterStatus,
  createMetafieldsFilterTransformer(),
  openedEmailsPost,
  relationKeys,
]);
