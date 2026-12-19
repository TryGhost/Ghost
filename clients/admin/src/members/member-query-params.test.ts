import {
  buildMemberListSearchParams,
  buildMemberOperationParams,
  getMemberActiveColumns,
} from './member-query-params';
import { describe, expect, it } from 'vitest';
import type { FilterPredicate } from '@/shared/filters';
import type { MemberActiveColumnOptions } from './member-query-params';
import type { Member, MemberSubscription } from '@tryghost/admin-x-framework/api/members';
import { CUSTOM_NAMESPACE, KeySchema } from '@tryghost/metafield-types/identity';

const sub = (overrides: Partial<MemberSubscription> = {}): MemberSubscription =>
  ({
    id: 'sub_1',
    status: 'active',
    current_period_end: '2030-01-01T00:00:00.000Z',
    start_date: '2024-01-01T00:00:00.000Z',
    plan: { id: 'plan_1', nickname: 'Monthly', interval: 'month', currency: 'usd', amount: 1000 },
    cancel_at_period_end: false,
    cancellation_reason: null,
    customer: { id: 'cust_1', name: 'Test', email: 'test@example.com' },
    price: {
      id: 'price_1',
      price_id: 'price_1',
      currency: 'usd',
      amount: 1000,
      nickname: 'Monthly',
      interval: 'month',
      type: 'recurring',
      tier: { id: 't_1', name: 'Tier' },
    },
    ...overrides,
  }) as MemberSubscription;

const member = (overrides: Partial<Member> = {}): Member =>
  ({
    id: 'm_1',
    email: 'test@example.com',
    name: 'Test',
    status: 'paid',
    subscriptions: [],
    ...overrides,
  }) as Member;

/**
 * The column a filter on this field earns, read the way the list reads it: a column is only
 * ever reached through the filter that raised it, so a test that hand-wrote one could pass
 * against a column the app can no longer produce.
 */
const columnFor = (field: string, options?: MemberActiveColumnOptions) => {
  const filters: FilterPredicate[] = [{ id: '1', field, operator: 'is', values: ['x'] }];
  return getMemberActiveColumns(filters, options)[0];
};

describe('member-query-params', () => {
  it('keeps search separate while deriving includes from active field metadata', () => {
    const filters: FilterPredicate[] = [
      {
        id: '1',
        field: 'subscriptions.status',
        operator: 'is',
        values: ['active'],
      },
      {
        id: '2',
        field: 'label',
        operator: 'is-any',
        values: ['vip'],
      },
    ];

    expect(
      buildMemberListSearchParams({
        filters,
        nql: 'label:[vip]+subscriptions.status:active',
        search: 'jamie',
      }),
    ).toEqual({
      include: 'labels,tiers,subscriptions',
      limit: '100',
      order: 'created_at desc',
      filter: 'label:[vip]+subscriptions.status:active',
      search: 'jamie',
    });
  });

  it('derives active columns from field metadata without a separate map', () => {
    const filters: FilterPredicate[] = [
      {
        id: '1',
        field: 'label',
        operator: 'is-any',
        values: ['vip'],
      },
      {
        id: '2',
        field: 'subscriptions.current_period_end',
        operator: 'is-or-less',
        values: ['2024-01-01'],
      },
    ];

    expect(getMemberActiveColumns(filters).map(({ key, label }) => ({ key, label }))).toEqual([
      {
        key: 'labels',
        label: 'Labels',
      },
      {
        key: 'subscriptions.current_period_end',
        label: 'Next billing date',
      },
    ]);
  });

  it('builds member operation params for filtered, searched, and unscoped actions', () => {
    expect(
      buildMemberOperationParams({
        nql: 'status:paid',
        search: 'jamie',
      }),
    ).toEqual({
      filter: 'status:paid',
      search: 'jamie',
    });

    expect(
      buildMemberOperationParams({
        nql: undefined,
        search: 'jamie',
      }),
    ).toEqual({
      search: 'jamie',
    });

    expect(
      buildMemberOperationParams({
        nql: undefined,
        search: '',
      }),
    ).toEqual({
      all: true,
    });
  });
});

describe('a subscription column reads the resolved current_subscription', () => {
  const activeMonthly = sub({
    id: 'a',
    status: 'active',
    plan: { id: 'p', nickname: 'M', interval: 'month', currency: 'usd', amount: 1000 },
  });
  const cancelledYearly = sub({
    id: 'c',
    status: 'canceled',
    plan: { id: 'p', nickname: 'Y', interval: 'year', currency: 'usd', amount: 10000 },
  });

  it('reads status and plan from current_subscription', () => {
    const m = member({
      current_subscription: activeMonthly,
      subscriptions: [activeMonthly, cancelledYearly],
    });
    expect(columnFor('subscriptions.status').getValue(m)).toEqual({ text: 'Active' });
    expect(columnFor('subscriptions.plan_interval').getValue(m)).toEqual({ text: 'Monthly' });
  });

  it('passes subscription timestamps to the list for publication-local formatting', () => {
    const m = member({ current_subscription: activeMonthly });
    expect(columnFor('subscriptions.start_date').getValue(m)).toEqual({
      date: activeMonthly.start_date,
    });
    expect(columnFor('subscriptions.current_period_end').getValue(m)).toEqual({
      date: activeMonthly.current_period_end,
    });
    expect(
      columnFor('subscriptions.current_period_end').getValue(
        member({ current_subscription: null }),
      ),
    ).toBeNull();
  });

  it('returns null when the member has no current subscription', () => {
    const m = member({ current_subscription: null, subscriptions: [cancelledYearly] });
    expect(columnFor('subscriptions.status').getValue(m)).toBeNull();
  });

  it('returns null when the field is absent', () => {
    const m = member({ subscriptions: [cancelledYearly] });
    expect(columnFor('subscriptions.status').getValue(m)).toBeNull();
  });
});

describe('custom field columns', () => {
  const customFields = [
    {
      namespace: CUSTOM_NAMESPACE,
      key: KeySchema.parse('job_title'),
      name: 'Job title',
      type: 'short_text' as const,
    },
    {
      namespace: CUSTOM_NAMESPACE,
      key: KeySchema.parse('shipping_address'),
      name: 'Shipping address',
      type: 'address' as const,
    },
  ];

  const filterOn = (key: string): FilterPredicate[] => [
    { id: '1', field: `metafields.custom.${key}`, operator: 'contains', values: ['x'] },
  ];

  it('names one column per field filtered on, from the field itself', () => {
    expect(
      getMemberActiveColumns(filterOn('job_title'), { customFields }).map(({ key, label }) => ({
        key,
        label,
      })),
    ).toEqual([{ key: 'metafields.custom.job_title', label: 'Job title' }]);
  });

  // The template resolves to one shared definition for every custom field, so two
  // filters must still produce two distinct columns rather than collapsing into one.
  it('gives two filtered fields a column each', () => {
    const filters = [...filterOn('job_title'), ...filterOn('shipping_address')];

    expect(getMemberActiveColumns(filters, { customFields }).map((column) => column.key)).toEqual([
      'metafields.custom.job_title',
      'metafields.custom.shipping_address',
    ]);
  });

  // No names supplied is what the flag being off looks like from here, and what the
  // moment before the fetch lands looks like too.
  it('adds no column when the field cannot be named', () => {
    expect(getMemberActiveColumns(filterOn('job_title'))).toEqual([]);
    expect(getMemberActiveColumns(filterOn('nonexistent'), { customFields })).toEqual([]);
  });

  // Naming the column waits on the fetch; asking for the values must not, or the list
  // fetches once without them and again once the names land.
  it('asks for values as soon as a custom field is filtered on, named or not', () => {
    expect(
      buildMemberListSearchParams({ filters: filterOn('job_title'), nql: 'x', search: '' })
        ?.include,
    ).toBe('labels,tiers,metafields');
  });

  it('reads a scalar value by key', () => {
    const m = member({ metafields: { custom: { job_title: 'Editor' } } });

    expect(columnFor('metafields.custom.job_title', { customFields }).getValue(m)).toEqual({
      text: 'Editor',
    });
  });

  it('reads a composite value as one line', () => {
    const m = member({
      metafields: {
        custom: {
          shipping_address: {
            line1: '1 Main St',
            city: 'Berlin',
            postal_code: '10115',
            country: 'DE',
          },
        },
      },
    });

    expect(columnFor('metafields.custom.shipping_address', { customFields }).getValue(m)).toEqual({
      text: '1 Main St, Berlin, 10115, Germany',
    });
  });

  it('returns null when the member has no value', () => {
    const m = member({ metafields: { custom: {} } });

    expect(columnFor('metafields.custom.job_title', { customFields }).getValue(m)).toBeNull();
  });
});
