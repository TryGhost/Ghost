import { useQueryClient, type Query } from '@tanstack/react-query';
import { useCallback } from 'react';
import { apiUrl, useFetchApi } from '../utils/api/fetch-api';

export interface PrivateSiteGrant {
  grant: string;
  expires_at: string;
}

export interface PrivateSiteGrantsResponseType {
  private_site_grants: PrivateSiteGrant[];
}

/** The request header that opens one page of a private site with a grant. */
export const PRIVATE_SITE_GRANT_HEADER = 'x-ghost-private-grant';

const dataType = 'PrivateSiteGrantsResponseType';

// A grant is reused while it has at least this long left, so a page it opens has time to load
export const PRIVATE_SITE_GRANT_MARGIN_MS = 20_000;
// and for no longer than this after it arrived, whatever the expiry says, in case this
// computer's clock is behind the server's
export const PRIVATE_SITE_GRANT_REUSE_MS = 30_000;

function reuseFor(query: Query<PrivateSiteGrantsResponseType>): number {
  const expiresAt = Date.parse(query.state.data?.private_site_grants[0]?.expires_at ?? '');
  if (Number.isNaN(expiresAt)) {
    return 0;
  }
  const receivedAt = query.state.dataUpdatedAt;
  return Math.max(
    0,
    Math.min(expiresAt - PRIVATE_SITE_GRANT_MARGIN_MS - receivedAt, PRIVATE_SITE_GRANT_REUSE_MS),
  );
}

/**
 * Returns a function that resolves a grant opening the private site's pages: the last one while
 * it is still good, otherwise a new one. It resolves null when the site gives none (it isn't
 * private), and rejects when the request fails, for example with a 404 from a Ghost version
 * without grants.
 */
export const useGetPrivateSiteGrant = () => {
  const fetchApi = useFetchApi();
  const queryClient = useQueryClient();

  return useCallback(async (): Promise<string | null> => {
    const data = await queryClient.fetchQuery<PrivateSiteGrantsResponseType>({
      queryKey: [dataType],
      queryFn: () =>
        fetchApi<PrivateSiteGrantsResponseType>(apiUrl('/settings/private_site_grants/')),
      staleTime: reuseFor,
      retry: false,
    });

    return data.private_site_grants[0]?.grant ?? null;
  }, [fetchApi, queryClient]);
};
