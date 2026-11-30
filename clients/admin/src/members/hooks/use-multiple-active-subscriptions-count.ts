import { MULTIPLE_ACTIVE_STRIPE_SUBSCRIPTIONS_FILTER } from '@/members/multiple-active-subscriptions';
import { useBrowseConfig } from '@tryghost/admin-x-framework/api/config';
import { useBrowseMembers } from '@tryghost/admin-x-framework/api/members';

interface UseMultipleActiveSubscriptionsCountOptions {
  enabled: boolean;
}

/**
 * Counts members with multiple active subscriptions, including those sharing a
 * Stripe customer. Older Core versions do not support this filter.
 */
export function useMultipleActiveSubscriptionsCount({
  enabled,
}: UseMultipleActiveSubscriptionsCountOptions) {
  const { data: configData } = useBrowseConfig();
  const supported = configData?.config.memberActiveSubscriptionFilter === true;
  const { data } = useBrowseMembers({
    searchParams: {
      filter: MULTIPLE_ACTIVE_STRIPE_SUBSCRIPTIONS_FILTER,
      limit: '1',
      fields: 'id',
      order: 'id',
    },
    defaultErrorHandler: false,
    enabled: enabled && supported,
    refetchOnMount: 'always',
    staleTime: 0,
  });

  return {
    count: supported ? (data?.meta?.pagination?.total ?? 0) : 0,
    hasResolvedCount: supported && data !== undefined,
  };
}
