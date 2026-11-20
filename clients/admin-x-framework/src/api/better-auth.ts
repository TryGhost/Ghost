import { createAuthClient } from 'better-auth/client';
import { twoFactorClient } from 'better-auth/client/plugins';
import { getGhostPaths } from '../utils/helpers';

/**
 * Better Auth's own client for Ghost's native staff auth routes, served at
 * `<admin>/ghost/api/admin/auth` on the `better-auth` engine. Spike (P-PLA-407):
 * Admin's `BetterAuthClient` wraps it in the screens' contract; nothing else
 * should call it directly.
 *
 * `twoFactorClient` adds `twoFactor.verifyTotp` and `verifyBackupCode`.
 * `@better-auth/sso`'s `ssoClient` only types the provider-management routes
 * Ghost disables, so SSO and Ghost's own plugin routes go through `$fetch`.
 */
export function createStaffAuthClient() {
  return createAuthClient({
    baseURL: `${window.location.origin}${getGhostPaths().apiRoot}/auth`,
    plugins: [twoFactorClient()],
    // Session atoms and refetch-on-focus are for apps that read the session
    // through this client; Admin reads it through its own API hooks
    sessionOptions: { refetchOnWindowFocus: false },
    disableDefaultFetchPlugins: true,
  });
}

export type StaffAuthClient = ReturnType<typeof createStaffAuthClient>;
