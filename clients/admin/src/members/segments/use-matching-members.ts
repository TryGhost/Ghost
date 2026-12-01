import { keepPreviousData } from '@tanstack/react-query';
import { useBrowseMembers } from '@tryghost/admin-x-framework/api/members';

// The rest are counted.
const PREVIEW_SIZE = 25;

/** The newest members a filter matches, and how many it matches. Without one, none. */
export function useMatchingMembers(filter?: string) {
  const { data, isLoading } = useBrowseMembers({
    searchParams: {
      filter: filter ?? '',
      limit: String(PREVIEW_SIZE),
      order: 'created_at desc',
    },
    placeholderData: keepPreviousData,
    defaultErrorHandler: false,
    enabled: Boolean(filter),
  });
  const members = (filter && data?.members) || [];
  const total = (filter && data?.meta?.pagination.total) || members.length;

  return { members, total, isLoading };
}
