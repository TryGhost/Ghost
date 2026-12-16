import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import { type User, hasAdminAccess, isOwnerUser } from '@tryghost/admin-x-framework/api/users';

/** Whether the server offers authenticator apps; older servers publish no `auth` on `/site/` */
export function useStaffTwoFactorAvailable(): boolean {
  const { data } = useBrowseSite();
  return data?.site.auth?.methods?.totp === true;
}

/** The Owner resets anyone's two-step, an Administrator anyone's but the Owner's; nobody their own */
export function canResetTwoFactor(viewer: User, target: User): boolean {
  if (viewer.id === target.id || !hasAdminAccess(viewer)) {
    return false;
  }
  return isOwnerUser(viewer) || !isOwnerUser(target);
}

/** Whether the staff profile shows a Security tab for `target` */
export function showsSecurityTab(viewer: User, target: User): boolean {
  return viewer.id === target.id || canResetTwoFactor(viewer, target);
}
