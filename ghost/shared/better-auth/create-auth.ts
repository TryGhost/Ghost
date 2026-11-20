// Minimal skips Kysely, which only serves direct connections and migrations;
// Ghost brings its own Knex adapter and knex-migrator
import { betterAuth } from 'better-auth/minimal';
import { createAuthMiddleware, isAPIError } from 'better-auth/api';
import type { Knex } from 'knex';
import { createKnexAdapter } from './knex-adapter';
import { rateLimitStorage, type Limiters } from './rate-limit';
import { ghostSso } from './plugins/sso';
import { appOAuthDisabledPaths, appOAuthPlugins, ghostApps } from './plugins/apps';
import { deleteAppTokens } from './plugins/app-clients';
import { ghostStaffSso, SSO_SESSION_MAX_AGE_MS, type StaffSsoOptions } from './plugins/staff-sso';
import {
  ghostSsoEnforcement,
  isSsoPath,
  type SsoEnforcementOptions,
} from './plugins/sso-enforcement';
import {
  DEVICE_TRUST_COOKIE,
  ghostDeviceVerification,
  verifiesNewSession,
  type DeviceVerificationCode,
} from './plugins/device-verification';
import { ghostSessionGate } from './plugins/session-gate';
import { ghostStaleCookies, type StaleCookie } from './plugins/stale-cookies';
import { ghostStaffLifecycle, type StaffStatuses } from './plugins/staff-lifecycle';
import { ghostStaffTwoFactor, type StaffTwoFactorOptions } from './plugins/staff-two-factor';
import { ROUTES } from './routes';
import {
  generateGhostId,
  ghostCreateDefaults,
  ghostModelOptions,
  ghostVirtualColumns,
} from './ghost-models';

export const BASE_PATH = '/ghost/api/admin/auth';
export const TWO_FACTOR_COOKIE_NAME = 'ghost-admin-two-factor';
export const TOTP_TRUST_COOKIE_NAME = 'ghost-admin-totp-trust';

type Logger = Record<'debug' | 'info' | 'warn' | 'error', (...args: unknown[]) => void>;

export type CreateAuthDeps = {
  db: Knex;
  /** The `admin_session_secret` setting */
  secret: string;
  /** `config.get('admin:sessionMaxAgeMs')` */
  sessionMaxAgeMs: number;
  urlUtils: {
    getSiteUrl(): string;
    getAdminUrl(): string | undefined;
    getAdminOrigin(): string;
    getSubdir(): string;
    isSSL(url: string): boolean;
  };
  password: {
    hash(password: string): Promise<string>;
    compare(password: string, hash: string): Promise<boolean>;
  };
  logger: Logger;
  /** Ghost's `spam` limiters, which also back the compatibility routes */
  limiters: Limiters;
  /** Emails a legacy password reset link; a locked user's sign-in sends one */
  sendPasswordResetEmail(email: string): Promise<void>;
  /** `security:staffDeviceVerification`, read per session so config changes apply */
  isStaffDeviceVerificationEnabled(): boolean;
  /** The `require_email_mfa` setting */
  isEmailMfaRequired(): boolean;
  /**
   * Emails a device verification code. A property, not a method: a method is checked
   * bivariantly, so a sender that needs more than the plugin sends would still compile.
   */
  sendDeviceVerificationCode: (message: DeviceVerificationCode) => Promise<void>;
  /** The legacy session's origin rule (Origin, else Referer, else the admin URL) */
  getRequestOrigin(headers: Headers): string | null;
  /**
   * Registers the OAuth provider and jwt plugins, which issue app tokens. Plugins are
   * fixed at boot, so this is the `apps` flag then.
   */
  apps: boolean;
  /** Ghost's session and device-trust cookie names, before any `__Host-` or `__Secure-` prefix */
  cookieNames: { session: string; device: string };
  /** The header Ghost sets to Express's `req.ip`, which Better Auth reads as the client IP */
  clientIpHeader: string;
  /** Starts every app token, so the Admin API can tell one apart from other Bearer credentials */
  appTokenPrefix: string;
  staffStatuses: StaffStatuses;
  /** Authenticator apps; omitted where `user_two_factors` doesn't exist, which turns them off */
  staffTwoFactor?: Omit<StaffTwoFactorOptions, 'trustDeviceMaxAgeSeconds'>;
  /** Team SSO; omitted where the `sso_providers` table doesn't exist, which turns it off */
  staffSso?: StaffSsoOptions &
    SsoEnforcementOptions & {
      /** Origins of an identity provider on a private network, which Better Auth otherwise refuses to fetch */
      privateIssuerOrigins?: string[];
    };
};

type SessionPins = { userId?: string; verified?: boolean; origin?: string | null };

const STAFF_SSO_OFF: Omit<NonNullable<CreateAuthDeps['staffSso']>, 'sso'> = {
  configProvider: null,
  acceptInvite: async () => null,
  isSsoRequired: async () => false,
  isOwner: async () => false,
  revokeStaffTokens: async () => {},
  setRequired: async () => {},
};

const CLEARS_FAILED_SIGN_INS: string[] = [ROUTES.signInEmail, ROUTES.resetPassword];

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;

const omitToken = (value: Record<string, unknown>) => {
  const rest = { ...value };
  delete rest.token;
  return rest;
};

/**
 * Removes session tokens from a native response body (plan §10): a top-level
 * `token` (`/sign-in/email`, `/change-password`), `session.token`
 * (`/get-session`) and each session's `token` (`/list-sessions`). The cookie
 * is the only place a session token leaves the server.
 */
export function stripSessionTokens(body: unknown): unknown {
  if (Array.isArray(body)) {
    return body.map((item) => (isPlainObject(item) ? omitToken(item) : item));
  }
  if (!isPlainObject(body)) {
    return body;
  }

  const stripped = omitToken(body);
  if (isPlainObject(stripped.session)) {
    stripped.session = omitToken(stripped.session);
  }
  return stripped;
}

// `__Host-` forces Path=/, so Ghost must own the whole admin host: its own hostname
// (cookies ignore the port), no subdirectory, which Ghost mounts on every host, and
// no admin URL path, which means a proxy serves Ghost under a prefix
function canUseHostCookies(urlUtils: CreateAuthDeps['urlUtils']): boolean {
  const adminUrl = urlUtils.getAdminUrl();
  if (!adminUrl) {
    return false;
  }
  const admin = new URL(adminUrl);
  return (
    admin.hostname !== new URL(urlUtils.getSiteUrl()).hostname &&
    admin.pathname === '/' &&
    !urlUtils.getSubdir()
  );
}

/** Builds the Better Auth instance with Ghost's options (plan §3.1). */
export function createAuth(deps: CreateAuthDeps) {
  const { urlUtils, cookieNames, clientIpHeader, staffStatuses } = deps;
  const staffSso = deps.staffSso ?? STAFF_SSO_OFF;
  // Origin only: Better Auth ignores basePath when baseURL has a path, so the
  // subdirectory goes in basePath, matching where Ghost mounts the request
  const adminOrigin = urlUtils.getAdminOrigin();
  // The cookie lives on the admin origin, so its security follows the admin URL
  const ssl = urlUtils.isSSL(adminOrigin);
  const hostCookies = ssl && canUseHostCookies(urlUtils);
  const cookiePrefix = hostCookies ? '__Host-' : '';
  const cookiePath = hostCookies ? '/' : `${urlUtils.getSubdir()}/ghost`;
  // The other HTTPS prefix, which a URL change may have left behind
  const staleCookies: StaleCookie[] = !ssl
    ? []
    : [cookieNames.session, cookieNames.device].map((name) =>
        hostCookies
          ? { name: `__Secure-${name}`, path: '/ghost' }
          : { name: `__Host-${name}`, path: '/' },
      );
  const appPlugins = deps.apps
    ? appOAuthPlugins({ adminOrigin, appTokenPrefix: deps.appTokenPrefix })
    : [];
  const [, appProvider] = appPlugins;

  return betterAuth({
    // Also Better Auth's only trusted origin, matching the legacy login-CSRF check
    baseURL: adminOrigin,
    basePath: `${urlUtils.getSubdir()}${BASE_PATH}`,
    // Better Auth trusts baseURL itself; a private identity provider is trusted for server-side fetches
    trustedOrigins: deps.staffSso?.privateIssuerOrigins ?? [],
    // `secrets` stops Better Auth reading BETTER_AUTH_SECRETS from the environment,
    // and `secret` keeps its legacy fallback off BETTER_AUTH_SECRET and AUTH_SECRET
    secret: deps.secret,
    secrets: [{ version: 1, value: deps.secret }],
    database: createKnexAdapter({
      db: deps.db,
      virtualColumns: ghostVirtualColumns,
      createDefaults: ghostCreateDefaults,
    }),
    ...ghostModelOptions,
    user: {
      ...ghostModelOptions.user,
      // Never `password`: additional fields are returned on user objects
      additionalFields: {
        // Filled by column defaults and createDefaults, not by Better Auth
        status: { type: 'string', required: false, input: false },
        slug: { type: 'string', required: false, input: false },
        last_seen: { type: 'date', required: false, input: false },
      },
    },
    session: {
      ...ghostModelOptions.session,
      // Better Auth takes seconds
      expiresIn: deps.sessionMaxAgeMs / 1000,
      // Absolute expiry, as with the legacy session
      disableSessionRefresh: true,
      additionalFields: {
        verified: { type: 'boolean', defaultValue: false, input: false },
        origin: { type: 'string', required: false, input: false },
        // How the session signed in; Require SSO keeps only `sso` sessions
        method: { type: 'string', required: false, input: false },
      },
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      // emailVerified is virtual and always true, so it proves nothing (plan §4.3)
      requireEmailVerification: false,
      password: {
        hash: (password) => deps.password.hash(password),
        verify: ({ hash, password }) => deps.password.compare(password, hash),
      },
    },
    // On by default in production only
    rateLimit: { enabled: true, customStorage: rateLimitStorage(deps.limiters) },
    disabledPaths: [
      ROUTES.signUpEmail,
      ROUTES.updateUser,
      ROUTES.changeEmail,
      ROUTES.deleteUser,
      ROUTES.signInSocial,
      ...appOAuthDisabledPaths(appPlugins),
      // Ghost writes the provider row itself; only sign-in and the callback are served
      '/sso/register',
      '/sso/providers',
      '/sso/get-provider',
      '/sso/update-provider',
      '/sso/delete-provider',
      '/sso/request-domain-verification',
      '/sso/verify-domain',
    ],
    hooks: {
      // A password change ends every other session, as PUT /users/password does
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === ROUTES.changePassword) {
          return { context: { body: { ...ctx.body, revokeOtherSessions: true } } };
        }
        return undefined;
      }),
      after: createAuthMiddleware(async (ctx) => {
        // As revokeUserSessions does: so a rollback to legacy can't revive them, and the app
        // tokens go with the sessions
        const changed = ctx.path === ROUTES.changePassword && ctx.context.newSession;
        if (changed && !isAPIError(ctx.context.returned)) {
          await deps.db('sessions').where({ user_id: changed.user.id }).del();
          await deleteAppTokens(ctx.context, { userId: changed.user.id });
        }

        // Server-side `auth.api` calls have no request and keep their tokens
        if (!ctx.request) {
          return undefined;
        }
        const returned = ctx.context.returned;

        // Clears this IP's failed sign-ins, as the compatibility routes do
        if (CLEARS_FAILED_SIGN_INS.includes(ctx.path) && !isAPIError(returned)) {
          const ip = ctx.request.headers.get(clientIpHeader) ?? undefined;
          // Awaited, so the next request sees the cleared count
          await deps.limiters
            .userLogin()
            .reset({ ip })
            .catch((err: unknown) => deps.logger.error(err));
        }

        if (Array.isArray(returned) || isPlainObject(returned)) {
          return ctx.json(stripSessionTokens(returned) as Record<string, unknown>);
        }
        return undefined;
      }),
    },
    databaseHooks: {
      session: {
        create: {
          async before(session, ctx) {
            const data: {
              verified?: boolean;
              origin?: string;
              method?: string;
              expiresAt?: Date;
            } = {};
            // SSO sessions go back through the identity provider after at most 7 days
            if (isSsoPath(ctx?.path)) {
              data.method = 'sso';
              const cap = new Date(Date.now() + SSO_SESSION_MAX_AGE_MS);
              if (session.expiresAt > cap) {
                data.expiresAt = cap;
              }
            }
            // A rotation (`/change-password` revoking others) replaces the current session
            const replaced = ctx?.context.session?.session as SessionPins | undefined;
            const rotated = replaced?.userId === session.userId ? replaced : undefined;

            // Never downgrades: createVerifiedSession passes `verified` itself
            if (
              rotated?.verified ||
              !deps.isStaffDeviceVerificationEnabled() ||
              (ctx && (await verifiesNewSession(session, ctx, deps)))
            ) {
              data.verified = true;
            }
            // Pinned at creation; resolvePrincipal treats a session without one as anonymous
            if (!session.origin) {
              const origin =
                rotated?.origin ?? (ctx?.headers ? deps.getRequestOrigin(ctx.headers) : null);
              if (origin) {
                data.origin = origin;
              }
            }
            return { data };
          },
        },
      },
    },
    plugins: [
      // First, so every other plugin's hooks see the gated request
      ghostSessionGate({ staffStatuses }),
      // Ahead of device verification, whose hook can end a sign-in with an error
      ghostStaleCookies(staleCookies),
      ghostStaffLifecycle({ sendPasswordResetEmail: deps.sendPasswordResetEmail, staffStatuses }),
      ghostSso({ staffStatuses }),
      // Only where staff SSO is available, so @better-auth/sso is never loaded otherwise
      ...(deps.staffSso ? [ghostStaffSso(deps.staffSso)] : []),
      // Ghost's own and cheap: always registered, so `auth.api` keeps its type
      ghostSsoEnforcement({ ...staffSso, available: !!deps.staffSso }),
      // Ahead of ghostDeviceVerification: a user with an authenticator app gets its step, not an email code
      ...(deps.staffTwoFactor
        ? [
            ghostStaffTwoFactor({
              ...deps.staffTwoFactor,
              trustDeviceMaxAgeSeconds: deps.sessionMaxAgeMs / 1000,
            }),
          ]
        : []),
      ghostDeviceVerification({
        isEnabled: deps.isStaffDeviceVerificationEnabled,
        isEmailMfaRequired: deps.isEmailMfaRequired,
        emailLimiter: deps.limiters.verificationEmail,
        sendCode: deps.sendDeviceVerificationCode,
      }),
      ghostApps(appProvider?.options ?? null),
      ...appPlugins,
    ],
    // Errors Better Auth redirects with (an SSO callback with a lost state cookie) land on
    // Admin's sign-in screen, which reads `?error=`, not Better Auth's own /error page
    onAPIError: { errorURL: `${adminOrigin}${urlUtils.getSubdir()}/ghost/#/signin` },
    telemetry: { enabled: false },
    logger: {
      log: (level, message, ...args) => deps.logger[level](message, ...args),
    },
    advanced: {
      database: { generateId: generateGhostId },
      // Express's req.ip, set by setClientIPHeader; IPv6 counts per /64, as Ghost's limiters key it
      ipAddress: { ipAddressHeaders: [clientIpHeader], ipv6Subnet: 64 },
      // Pinned: Better Auth turns both checks off when NODE_ENV is test or TEST is set
      disableOriginCheck: false,
      disableCSRFCheck: false,
      // Sets `Secure` and the `__Secure-` name prefix together, on an HTTPS admin URL only;
      // Better Auth has no `__Host-` option, so those cookies set both below
      useSecureCookies: ssl && !hostCookies,
      // Better Auth's own cookies, such as dont_remember, keep a prefix and `Secure` too
      ...(hostCookies && {
        cookiePrefix: '__Host-better-auth',
        defaultCookieAttributes: { secure: true },
      }),
      cookies: {
        session_token: {
          name: `${cookiePrefix}${cookieNames.session}`,
          attributes: {
            path: cookiePath,
            sameSite: ssl ? 'none' : 'lax',
            secure: ssl,
            httpOnly: true,
          },
        },
        // Signed and bound to the user; ghostDeviceVerification sets its lifetime
        [DEVICE_TRUST_COOKIE]: {
          name: `${cookiePrefix}${cookieNames.device}`,
          attributes: {
            path: cookiePath,
            sameSite: ssl ? 'none' : 'lax',
            secure: ssl,
            httpOnly: true,
          },
        },
        // twoFactor's pending sign-in and trusted device, kept off the frontend like the others
        two_factor: {
          name: `${cookiePrefix}${TWO_FACTOR_COOKIE_NAME}`,
          attributes: {
            path: cookiePath,
            sameSite: ssl ? 'none' : 'lax',
            secure: ssl,
            httpOnly: true,
          },
        },
        trust_device: {
          name: `${cookiePrefix}${TOTP_TRUST_COOKIE_NAME}`,
          attributes: {
            path: cookiePath,
            sameSite: ssl ? 'none' : 'lax',
            secure: ssl,
            httpOnly: true,
          },
        },
      },
    },
  });
}

export type GhostAuth = ReturnType<typeof createAuth>;
