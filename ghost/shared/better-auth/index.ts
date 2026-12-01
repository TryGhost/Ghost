import { defineModule } from '#support/module';
import { createAuth, type CreateAuthDeps, type GhostAuth } from './create-auth';
import { clearStaleTeamSsoAccounts } from './team-sso-bindings';
import type { DEVICE_VERIFICATION_ERROR_CODES } from './plugins/device-verification';
import type { STAFF_LIFECYCLE_ERROR_CODES } from './plugins/staff-lifecycle';

export type { CreateAuthDeps, GhostAuth } from './create-auth';
export type { DeviceVerificationCode } from './plugins/device-verification';
export type { StaffStatuses } from './plugins/staff-lifecycle';
export type { AppTokenRefusal, AppTokenRequest, ValidatedAppToken } from './plugins/apps';
export type { TeamSsoDeps, TeamSsoProvider } from './plugins/team-sso';

/** The error codes device verification throws, which Ghost's session controller maps */
export type DeviceVerificationErrorCodes = typeof DEVICE_VERIFICATION_ERROR_CODES;
/** The error codes staff lifecycle throws, which Ghost's session controller maps */
export type StaffLifecycleErrorCodes = typeof STAFF_LIFECYCLE_ERROR_CODES;

/**
 * Staff authentication under `auth:engine: better-auth`, as a shared module: bootstrap gathers its
 * dependencies and starts it, only under that engine and after settings, and boot registers the
 * instance with the legacy registry, where its readers reach it (`legacy-registry/better-auth.ts`).
 *
 * Building is synchronous. Its start awaits Better Auth's own deferred setup, so a bad setup
 * fails boot and not the first request.
 */
export const betterAuth = defineModule<CreateAuthDeps, GhostAuth>('Better Auth', {
  create: createAuth,
  start: async (auth: GhostAuth, deps) => {
    await auth.$context;
    if (deps.teamSso) {
      await clearStaleTeamSsoAccounts(deps.db, deps.teamSso.provider, deps.logger);
    }
  },
});
