import { createHmac, randomBytes } from 'node:crypto';
import { getCurrentAdapter } from '@better-auth/core/context';
import { APIError, BASE_ERROR_CODES } from '@better-auth/core/error';
import { defineErrorCodes } from '@better-auth/core/utils/error-codes';
import type { BetterAuthPlugin, GenericEndpointContext } from 'better-auth';
import { createAuthEndpoint, createAuthMiddleware } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { z } from 'zod';
import { ROUTES, SSO_PREFIX } from '../routes';

export const SSO_ENFORCEMENT_ERROR_CODES = defineErrorCodes({
  SSO_REQUIRED: 'Sign in with your organization’s single sign-on.',
  SSO_SESSION_REQUIRED: 'Sign in with single sign-on before requiring it.',
  INVALID_RECOVERY_CREDENTIALS: 'Your email, password or recovery code is incorrect.',
});
const ERRORS = SSO_ENFORCEMENT_ERROR_CODES;

export const SSO_RECOVERY_SIGN_IN = '/sso-recovery/sign-in';
const RECOVERY_IDENTIFIER = (userId: string) => `sso-recovery:${userId}`;
// Recovery codes last until used or replaced; the cleanup job only deletes expired rows
const NEVER = new Date('2100-01-01T00:00:00.000Z');
export const RECOVERY_CODE_COUNT = 10;

// Sign-in methods Require SSO turns off. SSO and server-side session creation stay.
const PASSWORD_PATHS: string[] = [
  ROUTES.signInEmail,
  ROUTES.signInMagicLink,
  ROUTES.magicLinkVerify,
  ROUTES.requestPasswordReset,
  ROUTES.resetPassword,
  ROUTES.passkeyVerifyAuthentication,
];

export type SsoEnforcementOptions = {
  /** `auth:sso:required` from config, else the `sso_providers` row */
  isSsoRequired(): Promise<boolean>;
  /** Owner is the only role recovery codes work for */
  isOwner(userId: string): Promise<boolean>;
  /** Revokes staff API tokens: PATs, and regenerates user-bound legacy api_keys */
  revokeStaffTokens(): Promise<void>;
  /** Stores `required`; Admin-configured only (config-managed is read-only) */
  setRequired(required: boolean): Promise<void>;
};

type Ctx = Pick<GenericEndpointContext, 'context'>;

const hashCode = (secret: string, userId: string, code: string) =>
  createHmac('sha256', secret)
    .update(`${userId}:${code.replace(/[^a-z0-9]/gi, '').toLowerCase()}`)
    .digest('hex');

// 10 random bytes as 16 base32 characters, shown as xxxx-xxxx-xxxx-xxxx
const newRecoveryCode = () => {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = randomBytes(16);
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  return chars.match(/.{4}/g)!.join('-');
};

/** Replaces the user's recovery codes with new ones, returned once. */
export async function replaceRecoveryCodes(ctx: Ctx, userId: string): Promise<string[]> {
  const adapter = await getCurrentAdapter(ctx.context.adapter);
  await adapter.deleteMany({
    model: 'verification',
    where: [{ field: 'identifier', value: RECOVERY_IDENTIFIER(userId) }],
  });
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
  for (const code of codes) {
    await ctx.context.internalAdapter.createVerificationValue({
      identifier: RECOVERY_IDENTIFIER(userId),
      value: hashCode(ctx.context.secret, userId, code),
      expiresAt: NEVER,
    });
  }
  return codes;
}

/** Spends a recovery code: true once per code, whatever the concurrency. */
export async function consumeRecoveryCode(ctx: Ctx, userId: string, code: string) {
  const adapter = await getCurrentAdapter(ctx.context.adapter);
  const deleted = await adapter.deleteMany({
    model: 'verification',
    where: [
      { field: 'identifier', value: RECOVERY_IDENTIFIER(userId) },
      { field: 'value', value: hashCode(ctx.context.secret, userId, code) },
    ],
  });
  return deleted === 1;
}

/**
 * Require SSO (plan Phase 8 v1). Refuses every non-SSO sign-in path while
 * required, and serves the Owner's recovery sign-in (password plus a
 * single-use code). Server-only `requireSso` switches it on.
 */
export const ghostSsoEnforcement = (
  options: SsoEnforcementOptions & {
    /** False where `sso_providers` doesn't exist yet, so nothing reads it */
    available: boolean;
  },
) =>
  ({
    id: 'ghost-sso-enforcement',
    $ERROR_CODES: SSO_ENFORCEMENT_ERROR_CODES,
    hooks: {
      before: [
        {
          // Always registered, so auth.api keeps its type; dormant without the table
          matcher: (ctx) =>
            !!ctx.path &&
            (ctx.path === '/sign-in/sso' ||
              ctx.path.startsWith(SSO_PREFIX) ||
              ctx.path === SSO_RECOVERY_SIGN_IN),
          handler: createAuthMiddleware(async () => {
            if (!options.available) {
              throw APIError.from('NOT_FOUND', BASE_ERROR_CODES.USER_NOT_FOUND);
            }
          }),
        },
        {
          // Also reached through auth.api from the compatibility routes (POST /session)
          matcher: (ctx) => !!ctx.path && PASSWORD_PATHS.includes(ctx.path),
          handler: createAuthMiddleware(async () => {
            if (await options.isSsoRequired()) {
              throw APIError.from('FORBIDDEN', ERRORS.SSO_REQUIRED);
            }
          }),
        },
      ],
    },
    endpoints: {
      /** The Owner's way in when the identity provider is down */
      ssoRecoverySignIn: createAuthEndpoint(
        SSO_RECOVERY_SIGN_IN,
        {
          method: 'POST',
          body: z.object({ email: z.string(), password: z.string(), code: z.string() }),
        },
        async (ctx) => {
          const refused = () => APIError.from('UNAUTHORIZED', ERRORS.INVALID_RECOVERY_CREDENTIALS);
          if (!(await options.isSsoRequired())) {
            throw refused();
          }
          const found = await ctx.context.internalAdapter.findUserByEmail(ctx.body.email, {
            includeAccounts: true,
          });
          const credential = found?.accounts.find((a) => a.providerId === 'credential');
          if (!found || !credential?.password || !(await options.isOwner(found.user.id))) {
            // Same cost as a real check, so timing doesn't tell owners apart
            await ctx.context.password.hash(ctx.body.password);
            throw refused();
          }
          const passwordOk = await ctx.context.password.verify({
            hash: credential.password,
            password: ctx.body.password,
          });
          // The password first, so a wrong one doesn't spend a code
          if (!passwordOk || !(await consumeRecoveryCode(ctx, found.user.id, ctx.body.code))) {
            throw refused();
          }
          const origin = ctx.request?.headers.get('origin') ?? ctx.context.baseURL;
          // Two factors, so verified; not SSO, so the 7-day cap doesn't apply
          const session = await ctx.context.internalAdapter.createSession(
            found.user.id,
            false,
            { verified: true, origin: new URL(origin).origin, method: 'recovery' },
            true,
          );
          await setSessionCookie(ctx, { session, user: found.user });
          return ctx.json({ user: { id: found.user.id } });
        },
      ),

      /**
       * Switches Require SSO on for an Admin-configured provider. Only the
       * Owner, from a session that signed in through SSO. Returns the
       * recovery codes once.
       */
      requireSso: createAuthEndpoint.serverOnly(
        { method: 'POST', body: z.object({ sessionToken: z.string() }) },
        async (ctx) => {
          const found = await ctx.context.internalAdapter.findSession(ctx.body.sessionToken);
          if (!found) {
            throw APIError.from('UNAUTHORIZED', BASE_ERROR_CODES.SESSION_EXPIRED);
          }
          const method = 'method' in found.session ? found.session.method : undefined;
          if (method !== 'sso' || !(await options.isOwner(found.user.id))) {
            throw APIError.from('FORBIDDEN', ERRORS.SSO_SESSION_REQUIRED);
          }
          const codes = await replaceRecoveryCodes(ctx, found.user.id);
          await options.setRequired(true);
          await signOutNonSsoSessions(ctx);
          await options.revokeStaffTokens();
          return ctx.json({ recoveryCodes: codes });
        },
      ),
    },
  }) satisfies BetterAuthPlugin;

/** Every session that didn't sign in through SSO ends, the legacy table's too. */
export async function signOutNonSsoSessions(ctx: Ctx) {
  const adapter = await getCurrentAdapter(ctx.context.adapter);
  // Two statements: SQL's `method <> 'sso'` never matches a NULL method
  await adapter.deleteMany({
    model: 'session',
    where: [{ field: 'method', value: 'sso', operator: 'ne' }],
  });
  await adapter.deleteMany({ model: 'session', where: [{ field: 'method', value: null }] });
}

export const isSsoPath = (path: string | undefined) => !!path && path.startsWith(SSO_PREFIX);
