import { expectTypeOf } from 'vitest';
import {
  type AcceptedKeys,
  type ReadsOf,
  alias,
  defineRelations,
  describeFilter,
  never,
} from '../../core/server/lib/filters';
import { memberFilter } from '../../core/server/models/member-filter';

type Members = typeof memberFilter;

type NamedKeys =
  | 'email'
  | 'label'
  | 'labels.slug'
  | 'tier'
  | 'subscribed'
  | 'segment'
  | 'opened_emails.post_id'
  | 'metafields.identity'
  | 'count.active_stripe_customers';

export function acceptedKeys() {
  expectTypeOf<Extract<NamedKeys, AcceptedKeys<Members>>>().toEqualTypeOf<NamedKeys>();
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

export function mistakes() {
  defineRelations({
    labels: {
      tableName: 'labels',
      type: 'manyToMany',
      joinTable: 'members_labels',
      // @ts-expect-error A join key must be a column of the join table.
      joinFrom: 'memberid',
      joinTo: 'label_id',
    },
  });

  const misspelt = alias({ label: 'labels.slg' });
  // @ts-expect-error A key must be rewritten into a path the relations reach.
  describeFilter('members', memberFilter.relations, [misspelt]);

  const undeclared = never(['password']);
  // @ts-expect-error A step must say which keys it rewrites.
  describeFilter('members', memberFilter.relations, [undeclared]);
}
