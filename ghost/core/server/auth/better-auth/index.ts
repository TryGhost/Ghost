import { defineModule } from '#support/module';
import { createAuth, type CreateAuthDeps, type GhostAuth } from './create-auth';

export type { CreateAuthDeps, GhostAuth } from './create-auth';
export type { DeviceVerificationCode } from './plugins/device-verification';
export type { StaffStatuses } from './plugins/staff-lifecycle';
export type { AppTokenRefusal, AppTokenRequest, ValidatedAppToken } from './plugins/apps';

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
  start: async (auth: GhostAuth) => {
    await auth.$context;
  },
});
