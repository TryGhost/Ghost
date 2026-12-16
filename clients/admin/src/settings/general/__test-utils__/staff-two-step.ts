import { siteResponse } from '@tryghost/test-data';
import type { SiteAuth } from '@tryghost/admin-x-framework/api/site';
import { fakeAdminEndpoint } from '@test-utils/acceptance';

/**
 * `/site/` from a server with authenticator apps on or off, one from before them
 * (`'no methods'`), or (null) one older than the Better Auth client, with no `auth`
 */
export function siteWithTotp(totp: boolean | 'no methods' | null) {
  const site = siteResponse();
  if (totp === null) {
    return site;
  }
  const auth: SiteAuth = { engine: 'better-auth', client: 'better-auth' };
  if (totp !== 'no methods') {
    auth.methods = { totp };
  }
  return { site: { ...site.site, auth } };
}

/** Better Auth's error body, which isn't Ghost's `{errors}` */
export function betterAuthError(status: number, code: string, extra: Record<string, unknown> = {}) {
  return new Response(JSON.stringify({ code, message: code, ...extra }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const RIGHT_CODE = '123456';
export const BACKUP_CODE = 'h7k2-9fqm';

export const backupCodes = (prefix = 'a') =>
  Array.from({ length: 10 }, (_, index) => `${prefix}${index}k2-9fqm`);

/** Accepts the right app code or backup code; anything else is a wrong code */
export function fakeCodeEndpoint(path: string, success: unknown) {
  return fakeAdminEndpoint('POST', path, ({ body }) => {
    const { code } = body as { code: string };
    return code === RIGHT_CODE || code === BACKUP_CODE
      ? success
      : betterAuthError(401, 'INVALID_CODE');
  });
}

export function fakeTwoFactorStatus(
  status: Partial<{
    enabled: boolean;
    backupCodesRemaining: number | null;
    required: boolean;
  }> = {},
) {
  return fakeAdminEndpoint('GET', '/auth/two-factor/status', {
    enabled: false,
    backupCodesRemaining: null,
    required: false,
    setupRequired: false,
    ...status,
  });
}
