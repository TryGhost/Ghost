import type { CreateAuthDeps } from '../../core/server/auth/better-auth';
import { DEVICE_COOKIE_NAME, SESSION_COOKIE_NAME } from '../../core/server/auth/admin-cookies';
import { APP_TOKEN_PREFIX } from '../../core/server/auth/app-token-prefix';
import { CLIENT_IP_HEADER } from '../../core/server/auth/better-auth/client-ip';
import { isActiveStaffStatus, WARN_STAFF_STATUSES } from '../../core/shared/staff-status';

/** Ghost's staff statuses, as bootstrap passes them to Better Auth's plugins. */
export const staffStatuses: CreateAuthDeps['staffStatuses'] = {
  isActive: isActiveStaffStatus,
  warn: WARN_STAFF_STATUSES,
};

/** The values bootstrap passes Better Auth from Core, for tests that build it themselves. */
export const coreAuthDeps: Pick<
  CreateAuthDeps,
  'cookieNames' | 'clientIpHeader' | 'appTokenPrefix' | 'staffStatuses'
> = {
  cookieNames: { session: SESSION_COOKIE_NAME, device: DEVICE_COOKIE_NAME },
  clientIpHeader: CLIENT_IP_HEADER,
  appTokenPrefix: APP_TOKEN_PREFIX,
  staffStatuses,
};
