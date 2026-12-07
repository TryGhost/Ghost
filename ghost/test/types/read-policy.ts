import { expectTypeOf } from 'vitest';
import type { Capability } from '../../core/server/auth/policy/capabilities';
import { memberReadPolicy } from '../../core/server/auth/policy/member-read-policy';
import {
  type ScopesFor,
  defineReadPolicy,
  scopesByKey,
} from '../../core/server/auth/policy/read-policy';
import { alias, describeFilter } from '../../core/server/lib/filters';
import { memberFilter } from '../../core/server/models/member-filter';

type Members = typeof memberFilter;
type Policy = typeof memberReadPolicy;

export function everySpellingOfAColumnGetsItsLine() {
  expectTypeOf<ScopesFor<Members, Policy, 'products.slug'>>().toEqualTypeOf<'product:browse'>();
  expectTypeOf<ScopesFor<Members, Policy, 'products'>>().toEqualTypeOf<'product:browse'>();
  expectTypeOf<ScopesFor<Members, Policy, 'product'>>().toEqualTypeOf<'product:browse'>();
  expectTypeOf<ScopesFor<Members, Policy, 'tiers'>>().toEqualTypeOf<'product:browse'>();
  expectTypeOf<ScopesFor<Members, Policy, 'tier'>>().toEqualTypeOf<'product:browse'>();
  expectTypeOf<ScopesFor<Members, Policy, 'email'>>().toEqualTypeOf<'member:read_email'>();
  expectTypeOf<ScopesFor<Members, Policy, 'members.email'>>().toEqualTypeOf<'member:read_email'>();
  expectTypeOf<ScopesFor<Members, Policy, 'status'>>().toEqualTypeOf<'member:browse'>();
  expectTypeOf<ScopesFor<Members, Policy, 'subscribed'>>().toEqualTypeOf<'newsletter:browse'>();
  expectTypeOf<ScopesFor<Members, Policy, 'opened_emails.post_id'>>().toEqualTypeOf<
    'email:browse' | 'member:read_activity'
  >();
  expectTypeOf<
    ScopesFor<Members, Policy, 'count.active_stripe_customers'>
  >().toEqualTypeOf<'member:read_billing'>();
}

export function runtimeDataIsDecidedAtRuntime() {
  expectTypeOf<ScopesFor<Members, Policy, 'segment'>>().toEqualTypeOf<Capability>();
  expectTypeOf<ScopesFor<Members, Policy, 'metafields.identity'>>().toEqualTypeOf<Capability>();
}

export function anAliasInheritsItsColumnsLine() {
  const plan = alias({ plan: 'products.slug' });
  const withPlan = describeFilter({
    table: 'members',
    relations: memberFilter.relations,
    filterOnly: memberFilter.filterOnly,
    transforms: [...memberFilter.transforms, plan],
  });
  expectTypeOf<ScopesFor<typeof withPlan, Policy, 'plan'>>().toEqualTypeOf<
    ScopesFor<Members, Policy, 'products.slug'>
  >();
  scopesByKey(withPlan, memberReadPolicy);
}

export function aPolicyNamesTheSchema() {
  defineReadPolicy({
    // @ts-expect-error A policy names a table of the schema.
    memberz: { default: 'member:browse' },
  });
  defineReadPolicy({
    members: {
      default: 'member:browse',
      // @ts-expect-error A policy names a column of its table.
      columns: { emial: 'member:read_email' },
    },
  });
}

export function everyFilterableColumnHasAScope() {
  const noTierDefault = defineReadPolicy({
    ...memberReadPolicy,
    products: { columns: { name: 'product:browse' } },
  });
  // @ts-expect-error A column a filter reads needs a line of its own or its table's default.
  scopesByKey(memberFilter, noTierDefault);
}
