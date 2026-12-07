import { mapKeyValues } from '@tryghost/mongo-utils';
import { relations } from '../data/schema/relations';
import { alias, aliasWith, describeFilter, rewriting } from '../lib/filters';
import { METAFIELDS_RELATION } from '../services/members-metafields/members-resource';
import { createMetafieldsFilterTransformer } from '../services/members-metafields/metafields/filter';
import { segmentStep } from '../services/segments/expansion';

// `subscribed` isn't a column. `subscribed:true` selects members subscribed to an active
// newsletter, and `subscribed:false` selects members subscribed to none.
const subscribedAsNewsletterStatus = rewriting(
  mapKeyValues({
    key: { from: 'subscribed', to: 'newsletters.status' },
    values: [
      { from: true, to: 'active' },
      { from: false, to: { $ne: 'active' } },
    ],
  }),
  { subscribed: 'newsletters.status' },
);

// `opened_emails.post_id` names the post of an email a member opened: the email's post, on a
// recipient row that was opened. mongo-knex can't compare a joined column with null, so the
// condition is written as `opened_at:>=0`, which selects the same rows as `opened_at:-null`.
const openedEmailsPost = rewriting(
  aliasWith({
    key: 'opened_emails.post_id',
    replacement: 'emails.post_id',
    condition: 'email_recipients.opened_at:>=0',
  }),
  { 'opened_emails.post_id': ['emails.post_id', 'email_recipients.opened_at'] },
);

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

export const memberFilter = describeFilter({
  table: 'members',
  relations: relations.members,
  filterOnly: {
    metafields: METAFIELDS_RELATION,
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
  },
  transforms: [
    segmentStep,
    subscribedAsNewsletterStatus,
    createMetafieldsFilterTransformer(),
    openedEmailsPost,
    relationKeys,
  ],
});
