import type { GhostAuth } from '../../../../shared/better-auth';
import { sessionCookies } from './session-controller';
import { getBetterAuth } from '../../../legacy-registry/better-auth';

export type StaffSessionsDeps = {
  /** Read per call: the instance is built by boot */
  getAuth(): Pick<
    GhostAuth['api'],
    'createVerifiedSession' | 'createSsoSession' | 'revokeUserSessions' | 'revokeAllSessions'
  > & {
    /** Registered only where authenticator apps can be on */
    resetTwoFactor?: GhostAuth['api'] extends { resetTwoFactor: infer Reset } ? Reset : never;
    requiresTwoFactorSignIn?: GhostAuth['api'] extends { requiresTwoFactorSignIn: infer Check }
      ? Check
      : never;
  };
  /** Deletes the user's legacy `sessions` rows */
  deleteLegacyUserSessions(userId: string): Promise<unknown>;
  getAdminOrigin(): string;
};

/** Session changes on security events under `better-auth` (plan §5.4, Phase 2 steps 7–8). */
export function createStaffSessions(deps: StaffSessionsDeps) {
  return {
    /**
     * Also deletes legacy rows, so a rollback to `legacy` can't revive them (plan §8), and the
     * user's app tokens. Legacy rows are deleted even when revoking the rest fails.
     */
    async revokeUserSessions(userId: string) {
      const results = await Promise.allSettled([
        deps.getAuth().revokeUserSessions({ body: { userId } }),
        deps.deleteLegacyUserSessions(userId),
      ]);
      for (const result of results) {
        if (result.status === 'rejected') {
          throw result.reason;
        }
      }
    },

    /**
     * Turns off another user's authenticator app, emails them, and signs them out everywhere.
     * Returns false where apps can't be on, as the plugin isn't registered.
     */
    async resetTwoFactor(
      userId: string,
      details: { actorName: string; userAgent?: string; ipAddress?: string },
    ): Promise<boolean> {
      const reset = deps.getAuth().resetTwoFactor;
      if (!reset) {
        return false;
      }
      await reset({ body: { userId, ...details } });
      await this.revokeUserSessions(userId);
      return true;
    },

    /** Whether signing the user in takes their authenticator app; false where apps can't be on */
    async requiresTwoFactorSignIn(userId: string): Promise<boolean> {
      const check = deps.getAuth().requiresTwoFactorSignIn;
      return !!check && (await check({ body: { userId } })).required;
    },

    /** Also deletes every app token. */
    async revokeAllSessions() {
      await deps.getAuth().revokeAllSessions();
    },

    /**
     * A verified session for a user who just proved who they are; returns its
     * `Set-Cookie`. Callers have passed the admin-origin check, and a session
     * without an origin is anonymous.
     */
    async createVerifiedSession(
      userId: string,
      { ipAddress, userAgent }: { ipAddress?: string; userAgent?: string } = {},
    ): Promise<string[]> {
      const { headers } = await deps.getAuth().createVerifiedSession({
        body: { userId, origin: deps.getAdminOrigin(), ipAddress, userAgent },
        returnHeaders: true,
      });
      return sessionCookies(headers);
    },

    /** As `createVerifiedSession`, for a user the SSO adapter resolved; unlocks a locked user */
    async createSsoSession(userId: string): Promise<string[]> {
      const { headers } = await deps.getAuth().createSsoSession({
        body: { userId, origin: deps.getAdminOrigin() },
        returnHeaders: true,
      });
      return sessionCookies(headers);
    },
  };
}

export type StaffSessions = ReturnType<typeof createStaffSessions>;

let staffSessions: StaffSessions | undefined;

/** Better Auth loads only under its engine, so callers check it first */
export default function getStaffSessions(): StaffSessions {
  if (!staffSessions) {
    const { knex } = require('../../data/db');
    const urlUtils = require('../../../shared/url-utils').default;

    staffSessions = createStaffSessions({
      getAuth: () => getBetterAuth().api,
      deleteLegacyUserSessions: (userId) => knex('sessions').where({ user_id: userId }).del(),
      getAdminOrigin: () => urlUtils.getAdminOrigin(),
    });
  }
  return staffSessions;
}
