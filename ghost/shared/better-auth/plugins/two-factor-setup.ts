import type { GenericEndpointContext } from 'better-auth';
import { ROUTES } from '../routes';

/**
 * A session sign-in held back until its user adds an authenticator app, under
 * `require_two_factor`. Its own module so ghostSessionGate and
 * ghostStaffTwoFactor can both use it without importing each other.
 */

export const SETUP_IDENTIFIER_PREFIX = 'two-factor-setup:';
// As long as an email code, plus time to find a phone and an app
const SETUP_TTL_MS = 30 * 60 * 1000;

type Ctx = Pick<GenericEndpointContext, 'context'>;

// What a session waiting to add an app may use, besides sign-out
const SETUP_PATHS: string[] = [
  ROUTES.twoFactorStatus,
  ROUTES.twoFactorSetup,
  ROUTES.twoFactorSetupVerify,
];
export const setupIdentifier = (sessionId: string) => `${SETUP_IDENTIFIER_PREFIX}${sessionId}`;

export type SessionRef = { id: string; token: string; userId: string };

export async function hasPendingSetup(ctx: Ctx, session: Pick<SessionRef, 'id' | 'userId'>) {
  const row = await ctx.context.internalAdapter.findVerificationValue(setupIdentifier(session.id));
  return !!row && row.value === session.userId && new Date(row.expiresAt).getTime() > Date.now();
}

/**
 * Whether ghostSessionGate lets a session waiting to add an app use a path: a
 * password sign-in under `require_two_factor` that has passed every other
 * step may only set the app up or sign out, not ask for an email code.
 */
export const allowsSetupPath = (path: string | undefined) =>
  !!path && (SETUP_PATHS.includes(path) || path === ROUTES.signOut);

/**
 * Holds a session that has passed sign-in back until its user adds an app.
 * The session stays unverified, so Admin and the Admin API treat it as
 * anonymous; only the setup endpoints accept it.
 */
export async function holdForSetup(ctx: Ctx, session: SessionRef) {
  await ctx.context.internalAdapter.updateSession(session.token, { verified: false });
  await ctx.context.internalAdapter.createVerificationValue({
    identifier: setupIdentifier(session.id),
    value: session.userId,
    expiresAt: new Date(Date.now() + SETUP_TTL_MS),
  });
}
