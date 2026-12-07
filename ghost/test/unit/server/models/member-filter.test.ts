import assert from 'node:assert/strict';
import { readsByKey } from '../../../../core/server/lib/filters';
import { memberFilter } from '../../../../core/server/models/member-filter';

describe('What each members filter key reads', function () {
  const reads = readsByKey(memberFilter);

  it('ends every spelling of a column at that column', function () {
    for (const key of ['tier', 'tiers', 'product', 'products', 'products.slug']) {
      assert.deepEqual(reads.get(key), ['products.slug'], key);
    }
    for (const key of ['label', 'labels', 'labels.slug']) {
      assert.deepEqual(reads.get(key), ['labels.slug'], key);
    }
    assert.deepEqual(reads.get('email'), ['members.email']);
    assert.deepEqual(reads.get('members.email'), ['members.email']);
  });

  it('follows a rewrite into every column it reads', function () {
    assert.deepEqual(reads.get('subscribed'), ['newsletters.status']);
    assert.deepEqual(reads.get('opened_emails.post_id'), [
      'emails.post_id',
      'email_recipients.opened_at',
    ]);
    assert.deepEqual(reads.get('count.active_stripe_customers'), [
      'members_stripe_customers_subscriptions.customer_id',
      'members_stripe_customers_subscriptions.status',
      'members_stripe_customers_subscriptions.cancel_at_period_end',
    ]);
  });

  it('reads a join table through the relation that joins it', function () {
    assert.deepEqual(reads.get('email_recipients.opened_at'), ['email_recipients.opened_at']);
    assert.deepEqual(reads.get('subscriptions.status'), [
      'members_stripe_customers_subscriptions.status',
    ]);
  });

  it('reads the custom fields table for a custom field, whichever field it names', function () {
    assert.deepEqual(reads.get('metafields.identity'), reads.get('metafields.value'));
    assert.ok(reads.get('metafields.identity')?.includes('members_metafield_values.metafield_key'));
  });
});
