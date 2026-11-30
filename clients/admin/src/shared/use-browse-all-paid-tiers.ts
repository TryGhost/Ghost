import { useBrowseTiers } from '@tryghost/admin-x-framework/api/tiers';
import { useEffect, useRef } from 'react';

/** Every paid tier, archived ones included. */
export const PAID_TIERS_SEARCH_PARAMS = { filter: 'type:paid', limit: 'all' } as const;

type BrowseTiersOptions = NonNullable<Parameters<typeof useBrowseTiers>[0]>;
type BrowseAllPaidTiersOptions = Omit<BrowseTiersOptions, 'searchParams'>;

/**
 * Browse every paid tier, even when Core caps `limit=all` and returns another
 * page. Consumers can wait for `isComplete` before treating the result as the
 * full set, or `isSettled` when an error is also a terminal state.
 */
export function useBrowseAllPaidTiers(options: BrowseAllPaidTiersOptions = {}) {
  const fetchingNextPage = useRef(false);
  const query = useBrowseTiers({
    ...options,
    searchParams: PAID_TIERS_SEARCH_PARAMS,
  });

  useEffect(() => {
    if (
      query.hasNextPage &&
      !query.isFetchingNextPage &&
      !fetchingNextPage.current &&
      !query.isError
    ) {
      fetchingNextPage.current = true;
      void query.fetchNextPage().finally(() => {
        fetchingNextPage.current = false;
      });
    }
  }, [query.fetchNextPage, query.hasNextPage, query.isError, query.isFetchingNextPage]);

  const isSettled =
    !query.isLoading && !query.isFetchingNextPage && (!query.hasNextPage || query.isError);

  return {
    ...query,
    isComplete: Boolean(query.data) && isSettled && !query.isError,
    isSettled,
  };
}
