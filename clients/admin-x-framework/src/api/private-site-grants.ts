import { useQueryClient, type Query, type QueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { z } from 'zod';
import { apiUrl, useFetchApi } from '../utils/api/fetch-api';
import { APIError } from '../utils/errors';

const PrivateSiteGrantSchema = z.object({
  grant: z.string().min(1),
  expires_at: z.string(),
});

const PrivateSiteGrantsResponseSchema = z.object({
  private_site_grants: z.array(PrivateSiteGrantSchema),
});

export type PrivateSiteGrant = z.infer<typeof PrivateSiteGrantSchema>;
export type PrivateSiteGrantsResponseType = z.infer<typeof PrivateSiteGrantsResponseSchema>;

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

// The 404 from a Ghost version without grants, kept for the rest of the session
const withoutGrants = new WeakMap<QueryClient, APIError>();

/**
 * Returns a function that resolves a grant opening the private site's pages: the last one while
 * it is still good, otherwise a new one. It resolves null when the site gives none (it isn't
 * private), and rejects when the request fails or its response doesn't match. After a 404 from
 * a Ghost version without grants, it rejects with that error from then on, without asking again.
 */
export const useGetPrivateSiteGrant = () => {
  const fetchApi = useFetchApi();
  const queryClient = useQueryClient();

  return useCallback(async (): Promise<string | null> => {
    const notFound = withoutGrants.get(queryClient);
    if (notFound) {
      throw notFound;
    }

    try {
      const data = await queryClient.fetchQuery<PrivateSiteGrantsResponseType>({
        queryKey: [dataType],
        queryFn: async () =>
          PrivateSiteGrantsResponseSchema.parse(
            await fetchApi<unknown>(apiUrl('/settings/private_site_grants/')),
          ),
        staleTime: reuseFor,
        retry: false,
      });

      return data.private_site_grants[0]?.grant ?? null;
    } catch (error) {
      if (error instanceof APIError && error.response?.status === 404) {
        withoutGrants.set(queryClient, error);
      }
      throw error;
    }
  }, [fetchApi, queryClient]);
};
