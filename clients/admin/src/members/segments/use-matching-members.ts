import { useBrowseMembers } from '@tryghost/admin-x-framework/api/members';
import { useEffect, useState } from 'react';
import { buildMemberListSearchParams } from '@/members/member-query-params';
import type { FilterPredicate } from '@/shared/filters';

// The rest are counted.
const PREVIEW_SIZE = 25;
// A filter can be slow, so one being typed isn't asked for until it settles.
const SETTLE_MS = 300;

export interface MatchingMembersOptions {
  /** The conditions the filter is written from, for the data their columns need. */
  filters?: FilterPredicate[];
  allWithoutFilter?: boolean;
}

/**
 * The newest members a filter matches, and how many it matches. Without one, none, or all of them
 * with `allWithoutFilter`.
 */
export function useMatchingMembers(
  filter?: string,
  { filters = [], allWithoutFilter = false }: MatchingMembersOptions = {},
) {
  const [settledFilter, setSettledFilter] = useState(filter);
  useEffect(() => {
    const timer = setTimeout(() => setSettledFilter(filter), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [filter]);

  const enabled = Boolean(filter) || allWithoutFilter;
  const isSettled = settledFilter === filter;
  const query = useBrowseMembers({
    searchParams: {
      ...buildMemberListSearchParams({ filters, nql: settledFilter, search: '' }),
      limit: String(PREVIEW_SIZE),
      order: 'created_at desc',
    },
    defaultErrorHandler: false,
    enabled: enabled && isSettled,
  });
  const isLoading = enabled && (!isSettled || query.isLoading);
  const data = enabled && !isLoading ? query.data : undefined;
  const members = data?.members ?? [];

  return {
    members,
    total: data?.meta?.pagination.total ?? members.length,
    isLoading,
    isError: enabled && !isLoading && query.isError,
    retry: () => void query.refetch(),
  };
}
