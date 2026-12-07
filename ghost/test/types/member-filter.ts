import { expectTypeOf } from 'vitest';
import {
  type AcceptedKeys,
  type ParsedFilter,
  type ReadsOf,
  alias,
  describeFilter,
  never,
} from '../../core/server/lib/filters';
import { memberFilter } from '../../core/server/models/member-filter';

type Members = typeof memberFilter;

type NamedKeys =
  | 'email'
  | 'members.email'
  | 'label'
  | 'labels.slug'
  | 'tier'
  | 'subscribed'
  | 'segment'
  | 'opened_emails.post_id'
  | 'email_recipients.opened_at'
  | 'subscriptions.status'
  | 'metafields.identity'
  | 'count.active_stripe_customers';

export function acceptedKeys() {
  expectTypeOf<Extract<NamedKeys, AcceptedKeys<Members>>>().toEqualTypeOf<NamedKeys>();
  expectTypeOf<Extract<'labels.slg' | 'emial', AcceptedKeys<Members>>>().toEqualTypeOf<never>();
}

export function readKeys() {
  expectTypeOf<ReadsOf<Members, 'email'>>().toEqualTypeOf<'email'>();
  expectTypeOf<ReadsOf<Members, 'label'>>().toEqualTypeOf<'labels.slug'>();
  expectTypeOf<ReadsOf<Members, 'tier'>>().toEqualTypeOf<'products.slug'>();
  expectTypeOf<ReadsOf<Members, 'tier_id'>>().toEqualTypeOf<'products.id'>();
  expectTypeOf<ReadsOf<Members, 'subscribed'>>().toEqualTypeOf<'newsletters.status'>();
  expectTypeOf<ReadsOf<Members, 'opened_emails.post_id'>>().toEqualTypeOf<
    'emails.post_id' | 'email_recipients.opened_at'
  >();
  expectTypeOf<ReadsOf<Members, 'metafields.value'>>().toEqualTypeOf<'metafields'>();
  expectTypeOf<
    ReadsOf<Members, 'count.active_stripe_customers'>
  >().toEqualTypeOf<'active_stripe_customers_count'>();
  expectTypeOf<ReadsOf<Members, 'segment'>>().toEqualTypeOf<string>();
}

export function steps() {
  const misspelt = alias({ label: 'labels.slg' });
  describeFilter({
    table: 'members',
    relations: memberFilter.relations,
    filterOnly: {},
    // @ts-expect-error A key must be rewritten into a path the relations reach.
    transforms: [misspelt],
  });

  const undeclared = never(['password']);
  describeFilter({
    table: 'members',
    relations: memberFilter.relations,
    filterOnly: {},
    // @ts-expect-error A step must say which keys it rewrites.
    transforms: [undeclared],
  });

  const plain = (filter: ParsedFilter): ParsedFilter => ({ ...filter, 'labels.slg': 'vip' });
  describeFilter({
    table: 'members',
    relations: memberFilter.relations,
    filterOnly: {},
    // @ts-expect-error A plain function must say which keys it rewrites too.
    transforms: [plain],
  });
}

export function aggregates() {
  describeFilter({
    table: 'members',
    relations: {},
    filterOnly: {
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
    },
    transforms: [],
  });

  describeFilter({
    table: 'members',
    relations: {},
    filterOnly: {
      paid_customers: {
        type: 'aggregate',
        // @ts-expect-error An aggregate's column must be a column of the tables it reads.
        aggregate: { fn: 'countDistinct', column: 'members_stripe_customers.customerid' },
        tableName: 'members_stripe_customers',
        joinFrom: 'member_id',
      },
    },
    transforms: [],
  });

  describeFilter({
    table: 'members',
    relations: {},
    filterOnly: {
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
    },
    transforms: [],
  });
}

export function overlappingNames() {
  describeFilter({
    table: 'members',
    relations: memberFilter.relations,
    filterOnly: {
      // @ts-expect-error A filter-only join can't take the name of a schema relation.
      labels: {
        type: 'aggregate',
        aggregate: { fn: 'count', column: 'members_labels.id' },
        tableName: 'members_labels',
        joinFrom: 'member_id',
      },
    },
    transforms: [],
  });
}
