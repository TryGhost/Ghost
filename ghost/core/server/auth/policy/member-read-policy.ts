import { defineReadPolicy } from './read-policy';

export type IllustrativeMemberScope =
  | 'member:read_email'
  | 'member:read_activity'
  | 'member:read_billing'
  | 'member:read_custom_fields';

const readEmail = 'member:read_email' satisfies IllustrativeMemberScope;
const readActivity = 'member:read_activity' satisfies IllustrativeMemberScope;
const readBilling = 'member:read_billing' satisfies IllustrativeMemberScope;
const readCustomFields = 'member:read_custom_fields' satisfies IllustrativeMemberScope;

export const memberReadPolicy = defineReadPolicy({
  members: { default: 'member:browse', columns: { email: readEmail } },
  members_labels: { default: 'member:browse' },
  members_products: { default: 'member:browse' },
  members_newsletters: { default: 'member:browse' },
  labels: { default: 'label:browse' },
  products: { default: 'product:browse' },
  newsletters: { default: 'newsletter:browse' },
  emails: { default: 'email:browse' },
  redirects: { default: 'link:browse' },
  offer_redemptions: { default: 'offer:browse' },
  email_recipients: { default: readActivity, columns: { member_email: readEmail } },
  members_click_events: { default: readActivity },
  members_created_events: { default: readActivity },
  members_subscription_created_events: { default: readActivity },
  members_feedback: { default: readActivity },
  members_current_subscription: { default: readBilling },
  members_stripe_customers_subscriptions: { default: readBilling },
  members_metafield_values: { default: readCustomFields },
});
