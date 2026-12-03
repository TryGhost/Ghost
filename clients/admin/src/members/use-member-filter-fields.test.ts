import { type ValueSource } from '@tryghost/shade/patterns';
import {
  buildOfferOptions,
  fromOfferFilterDisplayValues,
  toOfferFilterDisplayValues,
  useMemberFilterFields,
} from './use-member-filter-fields';
import { describe, expect, it, vi } from 'vitest';
import { memberFields } from './member-fields';
import { renderHook } from '@testing-library/react';
import { CUSTOM_NAMESPACE, KeySchema } from '@tryghost/metafield-types/identity';

vi.mock('@tryghost/shade', () => ({
  LucideIcon: new Proxy(
    {},
    {
      get() {
        return () => null;
      },
    },
  ),
}));

describe('useMemberFilterFields', () => {
  const labelValueSource = { id: 'labels', useOptions: vi.fn() } as unknown as ValueSource<string>;
  const postValueSource = { id: 'posts', useOptions: vi.fn() } as unknown as ValueSource<string>;
  const emailValueSource = { id: 'emails', useOptions: vi.fn() } as unknown as ValueSource<string>;
  const tierValueSource = { id: 'tiers', useOptions: vi.fn() } as unknown as ValueSource<string>;

  it('hydrates grouped member fields from the local schema', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        labelValueSource,
        newsletters: [{ slug: 'weekly', name: 'Weekly', status: 'active' }],
        paidMembersEnabled: true,
        emailFiltersEnabled: true,
        postValueSource,
        emailValueSource,
        tierValueSource,
        offers: [
          { id: 'offer_1', name: 'Offer', redemption_type: 'signup', cadence: 'month' } as never,
        ],
        membersTrackSources: true,
        emailTrackOpens: true,
        emailTrackClicks: true,
        siteTimezone: 'UTC',
      }),
    );

    expect(result.current.map((group) => group.group)).toEqual(['Basic', 'Subscription', 'Email']);

    const basicFields = result.current.find((group) => group.group === 'Basic')?.fields ?? [];
    const emailFields = result.current.find((group) => group.group === 'Email')?.fields ?? [];
    const labelField = basicFields.find((field) => field.key === 'label');
    const signupField = basicFields.find((field) => field.key === 'signup');
    const emailPostField = emailFields.find((field) => field.key === 'emails.post_id');

    expect(labelField?.operators?.map((operator) => operator.value)).toEqual(
      memberFields.label.operators,
    );
    expect(labelField).toMatchObject({
      options: [],
      valueSource: labelValueSource,
    });
    expect(labelField?.customRenderer).toBeTypeOf('function');

    expect(signupField).toMatchObject({
      options: [],
      valueSource: postValueSource,
    });

    expect(emailPostField).toMatchObject({
      options: [],
      valueSource: emailValueSource,
    });
  });

  it('shows the Email group when email sending is enabled', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        emailFiltersEnabled: true,
        siteTimezone: 'UTC',
      }),
    );

    const emailGroup = result.current.find((group) => group.group === 'Email');

    expect(emailGroup?.fields.map((field) => field.key)).toEqual([
      'email_count',
      'email_opened_count',
      'emails.post_id',
      'newsletter_feedback',
    ]);
  });

  it('keeps the feedback filter visible without a separate feature flag', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        emailFiltersEnabled: true,
        emailValueSource,
        siteTimezone: 'UTC',
      }),
    );

    const emailFields = result.current.find((group) => group.group === 'Email')?.fields ?? [];
    const feedbackField = emailFields.find((field) => field.key === 'newsletter_feedback');

    expect(feedbackField).toMatchObject({
      options: [],
      valueSource: emailValueSource,
    });
  });

  it('hydrates newsletter pattern fields with runtime labels', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        newsletters: [
          { slug: 'weekly', name: 'Weekly', status: 'active' },
          { slug: 'product', name: 'Product', status: 'active' },
        ],
        siteTimezone: 'UTC',
      }),
    );

    const newsletterGroup = result.current.find((group) => group.group === 'Newsletters');

    expect(newsletterGroup?.fields.map((field) => field.key)).toEqual([
      'subscribed',
      'newsletters.weekly',
      'newsletters.product',
    ]);

    expect(newsletterGroup?.fields[1]).toMatchObject({
      label: 'Weekly',
    });
  });

  it('keeps hydrated newsletter filters visible when only one active newsletter remains', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        newsletters: [{ slug: 'weekly', name: 'Weekly', status: 'active' }],
        hydratedNewsletterSlugs: ['weekly'],
        siteTimezone: 'UTC',
      }),
    );

    const allFields = result.current.flatMap((group) => group.fields);
    const weeklyField = allFields.find((field) => field.key === 'newsletters.weekly');

    expect(allFields.map((field) => field.key)).toContain('newsletters.weekly');
    expect(weeklyField).toMatchObject({
      label: 'Weekly',
    });
  });

  it('keeps hydrated archived newsletter filters visible', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        newsletters: [
          { slug: 'weekly', name: 'Weekly', status: 'archived' },
          { slug: 'product', name: 'Product', status: 'active' },
          { slug: 'daily', name: 'Daily', status: 'active' },
        ],
        hydratedNewsletterSlugs: ['weekly'],
        siteTimezone: 'UTC',
      }),
    );

    const newsletterGroup = result.current.find((group) => group.group === 'Newsletters');
    const weeklyField = newsletterGroup?.fields.find((field) => field.key === 'newsletters.weekly');

    expect(newsletterGroup?.fields.map((field) => field.key)).toContain('newsletters.weekly');
    expect(weeklyField).toMatchObject({
      label: 'Weekly',
    });
  });

  it('includes the gift status option', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        paidMembersEnabled: true,
        siteTimezone: 'UTC',
      }),
    );

    const subscriptionFields =
      result.current.find((group) => group.group === 'Subscription')?.fields ?? [];
    const statusField = subscriptionFields.find((field) => field.key === 'status');

    expect(statusField?.options?.map((o) => o.value)).toEqual(['paid', 'free', 'comped', 'gift']);
  });

  it('includes the membership tier filter when multiple paid tiers are available', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        paidMembersEnabled: true,
        hasMultipleTiers: true,
        tierValueSource,
        siteTimezone: 'UTC',
      }),
    );

    const subscriptionFields =
      result.current.find((group) => group.group === 'Subscription')?.fields ?? [];
    const tierField = subscriptionFields.find((field) => field.key === 'tier_id');

    expect(subscriptionFields.map((field) => field.key)).toContain('tier_id');
    expect(tierField).toMatchObject({
      valueSource: tierValueSource,
    });
  });

  it('includes the multiple active subscriptions filter after member status when affected members exist', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        paidMembersEnabled: true,
        multipleActiveSubscriptionsCount: 2,
        siteTimezone: 'UTC',
      }),
    );

    const subscriptionFields =
      result.current.find((group) => group.group === 'Subscription')?.fields ?? [];
    const fieldKeys = subscriptionFields.map((field) => field.key);

    expect(fieldKeys.indexOf('count.active_stripe_subscriptions')).toBe(
      fieldKeys.indexOf('status') + 1,
    );

    const multipleSubscriptionsField = subscriptionFields.find(
      (field) => field.key === 'count.active_stripe_subscriptions',
    );

    expect(multipleSubscriptionsField).toMatchObject({
      label: 'Multiple active subscriptions',
      type: 'select',
      hideOperatorSelect: true,
      options: [
        { value: 'true', label: 'Yes' },
        { value: 'false', label: 'No' },
      ],
    });
  });

  it('omits the multiple active subscriptions filter when no affected members exist', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        paidMembersEnabled: true,
        multipleActiveSubscriptionsCount: 0,
        siteTimezone: 'UTC',
      }),
    );

    const subscriptionFields =
      result.current.find((group) => group.group === 'Subscription')?.fields ?? [];

    expect(subscriptionFields.map((field) => field.key)).not.toContain(
      'count.active_stripe_subscriptions',
    );
  });

  it('keeps a saved customer-count filter visible as a disabled legacy field', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        paidMembersEnabled: true,
        hasLegacyCustomerFilter: true,
      }),
    );
    const fields = result.current.find((group) => group.group === 'Subscription')?.fields ?? [];
    expect(fields.find((field) => field.key === 'count.active_stripe_customers')).toMatchObject({
      label: 'Multiple active Stripe customers',
      readOnly: true,
    });
  });

  it('gives each defined custom field its own named entry', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        customFields: [
          {
            namespace: CUSTOM_NAMESPACE,
            key: KeySchema.parse('shipping_address'),
            name: 'Shipping address',
            type: 'address',
            status: 'active',
            access: { member: 'none' },
            created_at: '2026-08-05T00:00:00.000Z',
            updated_at: null,
          },
          {
            namespace: CUSTOM_NAMESPACE,
            key: KeySchema.parse('job_title'),
            name: 'Job title',
            type: 'short_text',
            status: 'active',
            access: { member: 'none' },
            created_at: '2026-08-05T00:00:00.000Z',
            updated_at: null,
          },
        ],
        siteTimezone: 'UTC',
      }),
    );

    const customFields =
      result.current.find((group) => group.group === 'Custom fields')?.fields ?? [];

    expect(customFields.map((field) => ({ key: field.key, label: field.label }))).toEqual([
      { key: 'metafields.custom.shipping_address', label: 'Shipping address' },
      { key: 'metafields.custom.job_title', label: 'Job title' },
    ]);
  });

  it('omits the custom fields group when no fields are defined', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        customFields: [],
        siteTimezone: 'UTC',
      }),
    );

    expect(result.current.map((group) => group.group)).not.toContain('Custom fields');
  });

  it('omits the custom fields group when none are passed at all', () => {
    const { result } = renderHook(() => useMemberFilterFields({ siteTimezone: 'UTC' }));

    expect(result.current.map((group) => group.group)).not.toContain('Custom fields');
  });

  it('hydrates grouped retention offers on the offer field', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        paidMembersEnabled: true,
        offers: [
          {
            id: 'offer_regular',
            name: 'Regular Offer',
            redemption_type: 'signup',
            cadence: 'month',
          },
          {
            id: 'offer_month_1',
            name: 'Retention A',
            redemption_type: 'retention',
            cadence: 'month',
          },
          {
            id: 'offer_month_2',
            name: 'Retention B',
            redemption_type: 'retention',
            cadence: 'month',
          },
          {
            id: 'offer_year_1',
            name: 'Retention C',
            redemption_type: 'retention',
            cadence: 'year',
          },
        ] as never,
        siteTimezone: 'UTC',
      }),
    );

    const subscriptionFields =
      result.current.find((group) => group.group === 'Subscription')?.fields ?? [];
    const offerField = subscriptionFields.find((field) => field.key === 'offer_redemptions');

    expect(offerField?.options).toEqual([
      { value: 'offer_regular', label: 'Regular Offer' },
      {
        value: 'retention:month',
        label: 'Monthly Retention',
        metadata: { offerIds: ['offer_month_1', 'offer_month_2'] },
      },
      {
        value: 'retention:year',
        label: 'Yearly Retention',
        metadata: { offerIds: ['offer_year_1'] },
      },
    ]);
    expect(offerField?.customValueRenderer).toBeTypeOf('function');
  });

  it('renders direct retention offer ids with the fetched offer label', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        paidMembersEnabled: true,
        offers: [
          {
            id: 'offer_month_1',
            name: 'Retention A',
            redemption_type: 'retention',
            cadence: 'month',
          },
        ] as never,
        siteTimezone: 'UTC',
      }),
    );

    const subscriptionFields =
      result.current.find((group) => group.group === 'Subscription')?.fields ?? [];
    const offerField = subscriptionFields.find((field) => field.key === 'offer_redemptions');

    expect(offerField?.customValueRenderer?.(['offer_month_1'], offerField.options || [])).toBe(
      'Retention A',
    );
  });

  it('includes relative operators and the renderer on date fields', () => {
    const { result } = renderHook(() =>
      useMemberFilterFields({
        paidMembersEnabled: true,
        siteTimezone: 'UTC',
      }),
    );

    const basicFields = result.current.find((group) => group.group === 'Basic')?.fields ?? [];
    const subscriptionFields =
      result.current.find((group) => group.group === 'Subscription')?.fields ?? [];
    const dateFields = [
      basicFields.find((field) => field.key === 'created_at'),
      basicFields.find((field) => field.key === 'last_seen_at'),
      subscriptionFields.find((field) => field.key === 'subscriptions.start_date'),
      subscriptionFields.find((field) => field.key === 'subscriptions.current_period_end'),
    ];

    for (const field of dateFields) {
      expect(field).toBeDefined();
      expect(field?.customRenderer).toBeTypeOf('function');
    }

    const createdAt = basicFields.find((field) => field.key === 'created_at');
    const periodEnd = subscriptionFields.find(
      (field) => field.key === 'subscriptions.current_period_end',
    );
    expect(createdAt?.customRenderer).toBeTypeOf('function');
    expect(createdAt?.operators?.map((op) => op.value)).toContain('in-the-last');

    expect(periodEnd?.customRenderer).toBeTypeOf('function');
    expect(periodEnd?.operators?.map((op) => op.value)).toContain('in-the-next');
  });
});

describe('retention offer helpers', () => {
  const offers = [
    { id: 'offer_regular', name: 'Regular Offer', redemption_type: 'signup', cadence: 'month' },
    { id: 'offer_month_1', name: 'Retention A', redemption_type: 'retention', cadence: 'month' },
    { id: 'offer_month_2', name: 'Retention B', redemption_type: 'retention', cadence: 'month' },
    { id: 'offer_year_1', name: 'Retention C', redemption_type: 'retention', cadence: 'year' },
  ] as const;

  it('builds grouped retention offer options', () => {
    const options = buildOfferOptions(offers as never);

    expect(options).toEqual([
      { value: 'offer_regular', label: 'Regular Offer' },
      {
        value: 'retention:month',
        label: 'Monthly Retention',
        metadata: { offerIds: ['offer_month_1', 'offer_month_2'] },
      },
      {
        value: 'retention:year',
        label: 'Yearly Retention',
        metadata: { offerIds: ['offer_year_1'] },
      },
    ]);
  });

  it('maps offer filter values between stored ids and grouped UI tokens', () => {
    const options = buildOfferOptions(offers as never);

    expect(
      toOfferFilterDisplayValues(['offer_month_1', 'offer_month_2', 'offer_regular'], options),
    ).toEqual(['retention:month', 'offer_regular']);

    expect(toOfferFilterDisplayValues(['offer_month_1'], options)).toEqual(['offer_month_1']);

    expect(fromOfferFilterDisplayValues(['retention:month', 'offer_regular'], options)).toEqual([
      'offer_month_1',
      'offer_month_2',
      'offer_regular',
    ]);
  });
});
