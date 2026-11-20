import { useMemo } from 'react';
import { type SiteAuth, useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import type { AuthClient } from './auth-client';
import { createBetterAuthClient } from './better-auth-client';
import { useGhostAuthClient } from './ghost-auth-client';

/**
 * How the site signs staff in, from `/site/`. Undefined while it loads, and
 * on a server older than the Better Auth client, which never sends it.
 */
export function useSiteAuth(): { auth: SiteAuth | undefined; isPending: boolean } {
  const { data, isLoading } = useBrowseSite({ defaultErrorHandler: false });
  return { auth: data?.site.auth, isPending: isLoading };
}

/**
 * The client the server asks for. Anything but an explicit `better-auth`
 * (a missing field, a failed or pending read) keeps the Ghost client, which
 * every server serves.
 */
export function useAuthClient(): AuthClient {
  const ghost = useGhostAuthClient();
  const { auth } = useSiteAuth();
  const native = auth?.client === 'better-auth';

  return useMemo(() => (native ? createBetterAuthClient(ghost) : ghost), [native, ghost]);
}
