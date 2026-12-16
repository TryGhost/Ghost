import crypto from 'node:crypto';
import { getCurrentAdapter, runWithTransaction } from '@better-auth/core/context';
import { APIError, BASE_ERROR_CODES } from '@better-auth/core/error';
import { createOTP } from '@better-auth/utils/otp';
import type { BetterAuthPlugin, GenericEndpointContext } from 'better-auth';
import {
  createAuthEndpoint,
  createAuthMiddleware,
  isAPIError,
  sessionMiddleware,
} from 'better-auth/api';
import { generateRandomString, symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto';
import { TWO_FACTOR_ERROR_CODES, twoFactor } from 'better-auth/plugins/two-factor';
import { z } from 'zod';
import { ghostTwoFactorSchema } from '../ghost-models';
import type { Limiter } from '../rate-limit';
import { ROUTES, TWO_FACTOR_PREFIX } from '../routes';
import { withoutSessionCookie } from './session-gate';
import {
  SETUP_IDENTIFIER_PREFIX,
  hasPendingSetup,
  holdForSetup,
  setupIdentifier,
  type SessionRef,
} from './two-factor-setup';

const DIGITS = 6;
const PERIOD_SECONDS = 30;
const BACKUP_CODE_COUNT = 10;
// No 0/o, 1/l/i: backup codes are read off paper
const BACKUP_CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
/** `advanced.cookies` keys of twoFactor's cookies, named by createAuth */
export const TWO_FACTOR_COOKIE = 'two_factor';
export const TRUST_DEVICE_COOKIE = 'trust_device';
// twoFactor's `verifications` identifiers: a pending sign-in's attempt counter, and trusted devices
const CHALLENGE_ATTEMPTS_PREFIX = '2fa-attempts-';
const TRUSTED_DEVICE_PREFIX = 'trust-device-';

/** A change to a staff user's two-step verification, which Ghost emails them about */
export type TwoFactorNoticeMessage = {
  email: string;
  change: 'enabled' | 'disabled' | 'backup_codes' | 'reset';
  /** Where the change was made: the user's own browser, or the Administrator's for a reset */
  userAgent: string | null;
  ipAddress: string | null;
  /** Who reset it, for `reset` */
  actorName?: string;
};

export const STAFF_TWO_FACTOR_ERROR_CODES = {
  TOO_MANY_ATTEMPTS: {
    code: 'TWO_FACTOR_PAUSED',
    message: 'Too many wrong codes. Wait a moment, then try again.',
  },
  SETUP_REPLACED: {
    code: 'TWO_FACTOR_SETUP_REPLACED',
    message: 'Setup was started again somewhere else. Scan the new code to continue.',
  },
  REQUIRED: {
    code: 'TWO_FACTOR_REQUIRED',
    message: "This site requires two-step verification, so it can't be turned off.",
  },
} as const;

export type StaffTwoFactorOptions = {
  /** The `staffAuthenticatorApp` labs flag, read per request */
  isEnabled(): boolean;
  /** The `require_two_factor` setting: staff without an app set one up when they sign in */
  isRequired(): boolean;
  /** Shown in the authenticator app beside the code: the site title */
  getIssuer(): string;
  /** Matches Ghost's device trust, so both remember a device for as long */
  trustDeviceMaxAgeSeconds: number;
  /** Ghost's `userTwoFactor` limiter: wrong codes per user pause for 30 seconds, then double */
  codeLimiter(): Limiter;
  /** Tells the user about a change to their two-step verification; a property, so checked strictly */
  sendNotice: (message: TwoFactorNoticeMessage) => Promise<void>;
};

export type TwoFactorRow = {
  id: string;
  userId: string;
  secret: string;
  backupCodes: string;
  verified: boolean | null;
};

type Ctx = Pick<GenericEndpointContext, 'context'>;

/** Ten codes like `h7k2-9fqm`, about 40 bits each */
export function generateBackupCodes(): string[] {
  const part = () =>
    Array.from(
      { length: 4 },
      () => BACKUP_CODE_ALPHABET[crypto.randomInt(BACKUP_CODE_ALPHABET.length)],
    ).join('');
  return Array.from({ length: BACKUP_CODE_COUNT }, () => `${part()}-${part()}`);
}

/** A typed backup code in its stored form: case, spaces and the dash don't matter */
export function normalizeBackupCode(code: string): string {
  const compact = code.toLowerCase().replace(/[\s-]/g, '');
  return compact.length === 8 ? `${compact.slice(0, 4)}-${compact.slice(4)}` : code;
}

export async function findTwoFactor(ctx: Ctx, userId: string): Promise<TwoFactorRow | null> {
  const adapter = await getCurrentAdapter(ctx.context.adapter);
  return adapter.findOne<TwoFactorRow>({
    model: 'twoFactor',
    where: [{ field: 'userId', value: userId }],
  });
}

export const isTwoFactorOn = (row: TwoFactorRow | null) => row?.verified === true;

/** The backup codes left, stored encrypted as twoFactor stores them */
export async function readBackupCodes(ctx: Ctx, row: TwoFactorRow): Promise<string[]> {
  const json = await symmetricDecrypt({ key: ctx.context.secretConfig, data: row.backupCodes });
  const codes: unknown = JSON.parse(json);
  return Array.isArray(codes) ? codes.filter((code) => typeof code === 'string') : [];
}

export const encryptBackupCodes = (ctx: Ctx, codes: string[]) =>
  symmetricEncrypt({ key: ctx.context.secretConfig, data: JSON.stringify(codes) });

/** Checks an authenticator-app code against the row's secret */
export async function verifyAppCode(ctx: Ctx, row: TwoFactorRow, code: string): Promise<boolean> {
  if (!/^\d{6}$/.test(code)) {
    return false;
  }
  const secret = await symmetricDecrypt({ key: ctx.context.secretConfig, data: row.secret });
  return createOTP(secret, { digits: DIGITS, period: PERIOD_SECONDS }).verify(code);
}

const appOnly = (path: string | undefined) => !!path?.startsWith(TWO_FACTOR_PREFIX);
const SIGN_IN_STEPS: string[] = [ROUTES.twoFactorVerifyTotp, ROUTES.twoFactorVerifyBackupCode];

/** Deletes a user's trusted-device records, so every device asks for the app again */
async function forgetTrustedDevices(ctx: Ctx, userId: string) {
  const adapter = await getCurrentAdapter(ctx.context.adapter);
  await adapter.deleteMany({
    model: 'verification',
    where: [
      { field: 'identifier', operator: 'starts_with', value: TRUSTED_DEVICE_PREFIX },
      { field: 'value', value: userId },
    ],
  });
}

/**
 * Turns a user's app off from the server, for an Administrator's reset: the
 * row, trusted devices and any setup waiting on a session go. The caller
 * revokes their sessions. Returns whether they had an app, set up or not.
 */
export async function removeTwoFactor(ctx: Ctx, userId: string): Promise<boolean> {
  const adapter = await getCurrentAdapter(ctx.context.adapter);
  const row = await findTwoFactor(ctx, userId);
  if (row) {
    await adapter.delete({ model: 'twoFactor', where: [{ field: 'id', value: row.id }] });
  }
  await forgetTrustedDevices(ctx, userId);
  await adapter.deleteMany({
    model: 'verification',
    where: [
      { field: 'identifier', operator: 'starts_with', value: SETUP_IDENTIFIER_PREFIX },
      { field: 'value', value: userId },
    ],
  });
  return !!row;
}

/**
 * Authenticator apps (TOTP) and their backup codes for staff, on Better
 * Auth's `twoFactor` (plan §3.3). Registered ahead of
 * ghostDeviceVerification: for a user with an app, twoFactor's sign-in hook
 * replaces the new session with its app-code step, so no email code is sent,
 * and the session the code creates is verified.
 *
 * Registered wherever `user_two_factors` exists, with the
 * `staffAuthenticatorApp` flag read per request, since Ghost(Pro) turns flags
 * on after boot. With the flag off nothing under `/two-factor/` is served and
 * sign-in ignores the app, so turning it off is the kill switch: enrolled
 * staff sign in as everyone else does.
 *
 * Enrolment is Ghost's own: twoFactor's `/enable` asks for the password, which
 * Ghost's flow doesn't, so only twoFactor's sign-in steps are registered and
 * these endpoints replace its management routes.
 *
 * With `require_two_factor` on, a password sign-in by someone without an app
 * ends, after any email code, in a session held back for setup
 * (`twoFactorSetupRequired: true`) until they add one.
 */
export function ghostStaffTwoFactor(options: StaffTwoFactorOptions) {
  const plugin = twoFactor({
    schema: ghostTwoFactorSchema,
    issuer: options.getIssuer(),
    trustDeviceMaxAge: options.trustDeviceMaxAgeSeconds,
    totpOptions: { digits: DIGITS, period: PERIOD_SECONDS },
    backupCodeOptions: {
      amount: BACKUP_CODE_COUNT,
      customBackupCodesGenerate: generateBackupCodes,
    },
    // Ghost's backoff (codeLimiter) replaces the account lockout
    accountLockout: { enabled: false },
    // Ghost's email code is ghostDeviceVerification, not twoFactor's OTP
    // (and OTP enrolment would write the virtual two_factor_enabled column)
  });

  /** Counts a code attempt against the user, before it is checked */
  async function countAttempt(userId: string) {
    const result = await options.codeLimiter().consume({ key: userId });
    if (!result.allowed) {
      const retryAfter = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
      // Better Auth's own error, which carries headers; not a GhostError
      // oxlint-disable-next-line ghost/ghost-custom/ghost-error-usage
      throw new APIError(
        'TOO_MANY_REQUESTS',
        { ...STAFF_TWO_FACTOR_ERROR_CODES.TOO_MANY_ATTEMPTS, retryAfter },
        { 'Retry-After': String(retryAfter) },
      );
    }
  }

  async function clearAttempts(ctx: Ctx, userId: string) {
    await options
      .codeLimiter()
      .reset({ key: userId })
      .catch((err: unknown) =>
        ctx.context.logger.error('Resetting the two-step code limit failed', err),
      );
  }

  /**
   * Checks a code from the signed-in user's app, or one of their backup codes,
   * which it spends. Both count against the same limit as sign-in.
   */
  async function checkCode(ctx: GenericEndpointContext, row: TwoFactorRow, code: string) {
    await countAttempt(row.userId);
    const typed = code.trim();
    if (await verifyAppCode(ctx, row, typed)) {
      await clearAttempts(ctx, row.userId);
      return;
    }

    const codes = await readBackupCodes(ctx, row);
    const backupCode = normalizeBackupCode(typed);
    if (codes.includes(backupCode)) {
      const adapter = await getCurrentAdapter(ctx.context.adapter);
      // Guarded on the codes it read, so a code is spent once
      const spent = await adapter.incrementOne<TwoFactorRow>({
        model: 'twoFactor',
        where: [
          { field: 'id', value: row.id },
          { field: 'backupCodes', value: row.backupCodes },
        ],
        increment: {},
        set: {
          backupCodes: await encryptBackupCodes(
            ctx,
            codes.filter((c) => c !== backupCode),
          ),
        },
      });
      if (spent) {
        await clearAttempts(ctx, row.userId);
        return;
      }
    }
    throw APIError.from('UNAUTHORIZED', TWO_FACTOR_ERROR_CODES.INVALID_CODE);
  }

  /** Emails the user; a failure is logged, since the change has been made */
  async function notify(
    ctx: Ctx,
    user: { email: string },
    session: { userAgent?: string | null; ipAddress?: string | null },
    change: TwoFactorNoticeMessage['change'],
  ) {
    await options
      .sendNotice({
        email: user.email,
        change,
        userAgent: session.userAgent ?? null,
        ipAddress: session.ipAddress ?? null,
      })
      .catch((err: unknown) =>
        ctx.context.logger.error('Emailing a two-step verification change failed', err),
      );
  }

  /**
   * The sign-in steps count against the user, whom the pending sign-in's
   * cookie names. Ghost's backoff replaces twoFactor's own limits, so the
   * challenge's attempt counter is rearmed: a pause doesn't end the sign-in.
   */
  async function countSignInAttempt(ctx: GenericEndpointContext) {
    const cookie = ctx.context.createAuthCookie(TWO_FACTOR_COOKIE);
    const identifier = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
    const pending = identifier
      ? await ctx.context.internalAdapter.findVerificationValue(identifier)
      : null;
    if (!identifier || !pending) {
      return;
    }
    await countAttempt(pending.value);
    const attempts = `${CHALLENGE_ATTEMPTS_PREFIX}${identifier}`;
    await ctx.context.internalAdapter.deleteVerificationByIdentifier(attempts);
    await ctx.context.internalAdapter.createVerificationValue({
      identifier: attempts,
      value: '0',
      expiresAt: new Date(pending.expiresAt),
    });
  }

  return {
    ...plugin,
    id: 'two-factor',
    hooks: {
      before: [
        {
          matcher: (ctx) => appOnly(ctx.path),
          handler: createAuthMiddleware(async (ctx) => {
            if (!options.isEnabled()) {
              throw APIError.from('NOT_FOUND', BASE_ERROR_CODES.USER_NOT_FOUND);
            }
            if (!SIGN_IN_STEPS.includes(ctx.path)) {
              return;
            }
            await countSignInAttempt(ctx);
            // Only the sign-in step: with a session twoFactor would verify a code for it, and
            // enable an unconfirmed app with no notice
            const body = ctx.body as { code?: unknown } | undefined;
            const code =
              ctx.path === ROUTES.twoFactorVerifyBackupCode && typeof body?.code === 'string'
                ? normalizeBackupCode(body.code)
                : body?.code;
            return {
              context: { headers: withoutSessionCookie(ctx), body: { ...body, code } },
            };
          }),
        },
      ],
      after: [
        ...plugin.hooks.after.map((hook) => ({
          ...hook,
          matcher: (ctx: Parameters<typeof hook.matcher>[0]) =>
            options.isEnabled() && hook.matcher(ctx),
        })),
        {
          matcher: (ctx) => options.isEnabled() && !!ctx.path && SIGN_IN_STEPS.includes(ctx.path),
          handler: createAuthMiddleware(async (ctx) => {
            const created = ctx.context.newSession;
            if (created && !isAPIError(ctx.context.returned)) {
              await clearAttempts(ctx, created.user.id);
            }
          }),
        },
        {
          // After twoFactor's own: a user it challenged has an app, and no new session
          matcher: (ctx) =>
            options.isEnabled() &&
            (ctx.path === ROUTES.signInEmail || ctx.path === ROUTES.deviceVerificationVerify),
          handler: createAuthMiddleware(async (ctx) => {
            if (isAPIError(ctx.context.returned) || !options.isRequired()) {
              return;
            }
            const signIn = ctx.path === ROUTES.signInEmail;
            // Both create the verified session: sign-in once past the email code, and the email
            // code's step by replacing the pending one. One still waiting for its code is held
            // back once the code is in.
            const session = ctx.context.newSession?.session as
              | (SessionRef & { verified?: boolean })
              | undefined;
            if (!session || session.verified !== true) {
              return;
            }
            if (isTwoFactorOn(await findTwoFactor(ctx, session.userId))) {
              return;
            }

            await holdForSetup(ctx, session);
            // So device verification neither emails a code nor trusts the device
            ctx.context.setNewSession(null);
            if (signIn) {
              return ctx.json({ twoFactorSetupRequired: true });
            }
            return ctx.json({ status: true, twoFactorSetupRequired: true });
          }),
        },
      ],
    },
    endpoints: {
      // Sign-in's code steps; the rest of twoFactor's routes are disabled in createAuth
      verifyTOTP: plugin.endpoints.verifyTOTP,
      verifyBackupCode: plugin.endpoints.verifyBackupCode,

      /** Whether the signed-in user has an app, and how many backup codes are left */
      getTwoFactorStatus: createAuthEndpoint(
        ROUTES.twoFactorStatus,
        { method: 'GET', use: [sessionMiddleware] },
        async (ctx) => {
          const row = await findTwoFactor(ctx, ctx.context.session.user.id);
          const enabled = isTwoFactorOn(row);
          return ctx.json({
            enabled,
            backupCodesRemaining: row && enabled ? (await readBackupCodes(ctx, row)).length : null,
            required: options.isRequired(),
            setupRequired: !enabled && (await hasPendingSetup(ctx, ctx.context.session.session)),
          });
        },
      ),

      /**
       * Starts adding an app: a new secret and backup codes, kept unconfirmed
       * until `/two-factor/setup/verify` proves the app has the secret.
       * Starting again replaces an unconfirmed one.
       */
      setUpTwoFactor: createAuthEndpoint(
        ROUTES.twoFactorSetup,
        { method: 'POST', use: [sessionMiddleware] },
        async (ctx) => {
          const { user } = ctx.context.session;
          const secret = generateRandomString(32);
          const backupCodes = generateBackupCodes();
          const data = {
            secret: await symmetricEncrypt({ key: ctx.context.secretConfig, data: secret }),
            backupCodes: await encryptBackupCodes(ctx, backupCodes),
            verified: false,
          };
          await runWithTransaction(ctx.context.adapter, async () => {
            const adapter = await getCurrentAdapter(ctx.context.adapter);
            // Locks the user's row without writing to it, so setups for one
            // user run one at a time: user_id has no unique key yet (PLA-773)
            if (
              !(await adapter.update({
                model: 'user',
                where: [{ field: 'id', value: user.id }],
                update: {},
              }))
            ) {
              throw APIError.from('NOT_FOUND', BASE_ERROR_CODES.USER_NOT_FOUND);
            }
            const existing = await findTwoFactor(ctx, user.id);
            if (isTwoFactorOn(existing)) {
              throw APIError.from('BAD_REQUEST', TWO_FACTOR_ERROR_CODES.TOTP_ALREADY_ENABLED);
            }
            if (existing) {
              // Confirming doesn't take the lock, so this stops a setup confirmed
              // since the read above from being replaced with an unchecked secret
              const replaced = await adapter.incrementOne<TwoFactorRow>({
                model: 'twoFactor',
                where: [
                  { field: 'id', value: existing.id },
                  { field: 'verified', value: false },
                ],
                increment: {},
                set: data,
              });
              if (!replaced) {
                throw APIError.from('BAD_REQUEST', TWO_FACTOR_ERROR_CODES.TOTP_ALREADY_ENABLED);
              }
            } else {
              await adapter.create({ model: 'twoFactor', data: { ...data, userId: user.id } });
            }
          });

          const totpURI = createOTP(secret, { digits: DIGITS, period: PERIOD_SECONDS }).url(
            options.getIssuer(),
            user.email,
          );
          return ctx.json({
            totpURI,
            // For typing in by hand: the base32 key the URI carries
            secret: new URL(totpURI).searchParams.get('secret'),
            backupCodes,
          });
        },
      ),

      /** Confirms the app with its first code, which turns two-step verification on */
      verifyTwoFactorSetup: createAuthEndpoint(
        ROUTES.twoFactorSetupVerify,
        { method: 'POST', body: z.object({ code: z.string() }), use: [sessionMiddleware] },
        async (ctx) => {
          const { user } = ctx.context.session;
          const row = await findTwoFactor(ctx, user.id);
          if (!row) {
            throw APIError.from('BAD_REQUEST', TWO_FACTOR_ERROR_CODES.TOTP_NOT_ENABLED);
          }
          if (isTwoFactorOn(row)) {
            throw APIError.from('BAD_REQUEST', TWO_FACTOR_ERROR_CODES.TOTP_ALREADY_ENABLED);
          }
          await countAttempt(user.id);
          if (!(await verifyAppCode(ctx, row, ctx.body.code.trim()))) {
            throw APIError.from('UNAUTHORIZED', TWO_FACTOR_ERROR_CODES.INVALID_CODE);
          }
          await clearAttempts(ctx, user.id);

          const adapter = await getCurrentAdapter(ctx.context.adapter);
          // Guarded on `verified`, so two confirmations turn it on once, and on
          // the secret, so a setup started since can't swap in an unchecked one
          const confirmed = await adapter.incrementOne<TwoFactorRow>({
            model: 'twoFactor',
            where: [
              { field: 'id', value: row.id },
              { field: 'secret', value: row.secret },
              { field: 'verified', value: false },
            ],
            increment: {},
            set: { verified: true },
          });
          if (!confirmed) {
            // Either another confirmation won, or a newer setup replaced the secret checked
            throw APIError.from(
              'BAD_REQUEST',
              isTwoFactorOn(await findTwoFactor(ctx, user.id))
                ? TWO_FACTOR_ERROR_CODES.TOTP_ALREADY_ENABLED
                : STAFF_TWO_FACTOR_ERROR_CODES.SETUP_REPLACED,
            );
          }

          // A session held back for setup has passed every other step, so the app finishes its sign-in
          const { session } = ctx.context.session;
          await notify(ctx, user, session, 'enabled');
          if (await hasPendingSetup(ctx, session)) {
            await ctx.context.internalAdapter.updateSession(session.token, { verified: true });
            await ctx.context.internalAdapter.deleteVerificationByIdentifier(
              setupIdentifier(session.id),
            );
          }
          return ctx.json({ status: true });
        },
      ),

      /** New backup codes, after a code from the app or a backup code; the old ones stop working */
      regenerateBackupCodes: createAuthEndpoint(
        ROUTES.twoFactorBackupCodes,
        { method: 'POST', body: z.object({ code: z.string() }), use: [sessionMiddleware] },
        async (ctx) => {
          const { user, session } = ctx.context.session;
          const row = await findTwoFactor(ctx, user.id);
          if (!row || !isTwoFactorOn(row)) {
            throw APIError.from('BAD_REQUEST', TWO_FACTOR_ERROR_CODES.TWO_FACTOR_NOT_ENABLED);
          }
          await checkCode(ctx, row, ctx.body.code);

          const backupCodes = generateBackupCodes();
          const adapter = await getCurrentAdapter(ctx.context.adapter);
          await adapter.update({
            model: 'twoFactor',
            where: [{ field: 'id', value: row.id }],
            update: { backupCodes: await encryptBackupCodes(ctx, backupCodes) },
          });
          await notify(ctx, user, session, 'backup_codes');
          return ctx.json({ backupCodes });
        },
      ),

      /**
       * Turns the app off, after a code from it or a backup code. Signs the
       * user out everywhere else and forgets trusted devices. Refused while
       * the site requires two-step verification.
       */
      disableTwoFactor: createAuthEndpoint(
        ROUTES.twoFactorDisable,
        { method: 'POST', body: z.object({ code: z.string() }), use: [sessionMiddleware] },
        async (ctx) => {
          const { user, session } = ctx.context.session;
          if (options.isRequired()) {
            throw APIError.from('FORBIDDEN', STAFF_TWO_FACTOR_ERROR_CODES.REQUIRED);
          }
          const row = await findTwoFactor(ctx, user.id);
          if (!row || !isTwoFactorOn(row)) {
            throw APIError.from('BAD_REQUEST', TWO_FACTOR_ERROR_CODES.TWO_FACTOR_NOT_ENABLED);
          }
          await checkCode(ctx, row, ctx.body.code);

          await removeTwoFactor(ctx, user.id);
          const adapter = await getCurrentAdapter(ctx.context.adapter);
          await adapter.deleteMany({
            model: 'session',
            where: [
              { field: 'userId', value: user.id },
              { field: 'id', operator: 'ne', value: session.id },
            ],
          });
          const trust = ctx.context.createAuthCookie(TRUST_DEVICE_COOKIE);
          ctx.setCookie(trust.name, '', { ...trust.attributes, maxAge: 0 });

          await notify(ctx, user, session, 'disabled');
          return ctx.json({ status: true });
        },
      ),

      /**
       * Whether signing the user in takes the app: they have one, or the site
       * requires one. A password reset then signs them out instead of in, as
       * the emailed link proves only the email address.
       */
      requiresTwoFactorSignIn: createAuthEndpoint.serverOnly(
        { method: 'POST', body: z.object({ userId: z.string() }) },
        async (ctx) => {
          if (!options.isEnabled()) {
            return { required: false };
          }
          const required =
            options.isRequired() || isTwoFactorOn(await findTwoFactor(ctx, ctx.body.userId));
          return { required };
        },
      ),

      /**
       * An Administrator's reset of someone else's app, for the Admin API,
       * which checks who may do it and revokes the user's sessions.
       */
      resetTwoFactor: createAuthEndpoint.serverOnly(
        {
          method: 'POST',
          body: z.object({
            userId: z.string(),
            actorName: z.string().optional(),
            userAgent: z.string().nullish(),
            ipAddress: z.string().nullish(),
          }),
        },
        async (ctx) => {
          const { userId, actorName, userAgent, ipAddress } = ctx.body;
          const user = await ctx.context.internalAdapter.findUserById(userId);
          if (!user) {
            throw APIError.from('NOT_FOUND', BASE_ERROR_CODES.USER_NOT_FOUND);
          }
          const removed = await removeTwoFactor(ctx, userId);
          if (removed) {
            await options
              .sendNotice({
                email: user.email,
                change: 'reset',
                actorName,
                userAgent: userAgent ?? null,
                ipAddress: ipAddress ?? null,
              })
              .catch((err: unknown) =>
                ctx.context.logger.error('Emailing a two-step verification reset failed', err),
              );
          }
          return { reset: removed };
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}

/**
 * Whether a password sign-in's new session starts verified because the user
 * has an app: twoFactor then either replaces it with the app-code step, or
 * keeps it because the device is trusted for the app, which then stands in
 * for the email code (`require_email_mfa` only applies to staff without one).
 */
export async function hasTwoFactorSignIn(
  ctx: GenericEndpointContext,
  userId: string,
  options: Pick<StaffTwoFactorOptions, 'isEnabled'> | undefined,
): Promise<boolean> {
  if (!options?.isEnabled() || ctx.path !== ROUTES.signInEmail) {
    return false;
  }
  return isTwoFactorOn(await findTwoFactor(ctx, userId));
}
