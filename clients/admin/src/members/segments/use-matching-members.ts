import { useBrowseMembers } from '@tryghost/admin-x-framework/api/members';
import { useEffect, useState } from 'react';
import { buildMemberListSearchParams } from '@/members/member-query-params';
import type { FilterPredicate } from '@/shared/filters';

const PREVIEW_SIZE = 25;
// A filter can be slow, so one being typed isn't asked for until it settles.
const SETTLE_MS = 300;

export function useMatchingMembers(filter: string | undefined, filters: FilterPredicate[]) {
  const [settledFilter, setSettledFilter] = useState(filter);
  useEffect(() => {
    const timer = setTimeout(() => setSettledFilter(filter), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [filter]);

  const enabled = Boolean(filter);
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
