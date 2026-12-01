import { createAuthClient } from 'better-auth/client';
import { twoFactorClient } from 'better-auth/client/plugins';
import { getGhostPaths } from '../utils/helpers';

/**
 * Better Auth's client for Ghost's native staff auth routes under
 * `<admin>/ghost/api/admin/auth`, served on the `better-auth` engine. Admin's
 * sign-in screens wrap it in their own contract; Ghost's own plugin routes go
 * through `$fetch`.
 */
export function createStaffAuthClient() {
  return createAuthClient({
    baseURL: `${window.location.origin}${getGhostPaths().apiRoot}/auth`,
    plugins: [twoFactorClient()],
    // Admin reads the session through its own API hooks, not this client's atoms
    sessionOptions: { refetchOnWindowFocus: false },
    disableDefaultFetchPlugins: true,
  });
}

export type StaffAuthClient = ReturnType<typeof createStaffAuthClient>;
