import { expectTypeOf } from 'vitest';
import type { ColumnsRead, ReachableColumns } from '../../core/server/lib/filters';
import { memberFilter } from '../../core/server/models/member-filter';

type Members = typeof memberFilter;

export function everySpellingEndsAtItsColumn() {
  expectTypeOf<ColumnsRead<Members, 'products.slug'>>().toEqualTypeOf<'products.slug'>();
  expectTypeOf<ColumnsRead<Members, 'products'>>().toEqualTypeOf<'products.slug'>();
  expectTypeOf<ColumnsRead<Members, 'product'>>().toEqualTypeOf<'products.slug'>();
  expectTypeOf<ColumnsRead<Members, 'tiers'>>().toEqualTypeOf<'products.slug'>();
  expectTypeOf<ColumnsRead<Members, 'tier'>>().toEqualTypeOf<'products.slug'>();
  expectTypeOf<ColumnsRead<Members, 'email'>>().toEqualTypeOf<'members.email'>();
  expectTypeOf<ColumnsRead<Members, 'members.email'>>().toEqualTypeOf<'members.email'>();
  expectTypeOf<
    ColumnsRead<Members, 'subscriptions.status'>
  >().toEqualTypeOf<'members_stripe_customers_subscriptions.status'>();
}

export function aRewriteReadsEveryColumnItNames() {
  expectTypeOf<ColumnsRead<Members, 'opened_emails.post_id'>>().toEqualTypeOf<
    'emails.post_id' | 'email_recipients.opened_at'
  >();
  expectTypeOf<ColumnsRead<Members, 'count.active_stripe_customers'>>().toEqualTypeOf<
    | 'members_stripe_customers_subscriptions.customer_id'
    | 'members_stripe_customers_subscriptions.status'
    | 'members_stripe_customers_subscriptions.cancel_at_period_end'
  >();
}

export function runtimeDataReadsAnything() {
  expectTypeOf<ColumnsRead<Members, 'segment'>>().toEqualTypeOf<string>();
  expectTypeOf<ColumnsRead<Members, 'metafields.identity'>>().toEqualTypeOf<string>();
}

export function reachableColumns() {
  type Named = 'members.email' | 'products.slug' | 'members_labels.label_id';
  expectTypeOf<
    Extract<Named | 'members_stripe_customers.member_id', ReachableColumns<Members>>
  >().toEqualTypeOf<Named>();
}
