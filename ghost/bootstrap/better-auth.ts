import * as security from '@tryghost/security';
import type { CreateAuthDeps, GhostAuth } from '../shared/better-auth';
import { provideLogger } from './logging';

type BetterAuthModule = typeof import('../shared/better-auth').betterAuth;

// The Better Auth module this thread starts, on globalThis under a Symbol.for
// key, as in shared.ts: a source and a compiled copy of this file each load
// their own copy of the module, and only the one recorded first is started, so
// the thread has one instance.
const moduleKey = Symbol.for('ghost/bootstrap/better-auth:module');
type ModuleSlot = { [moduleKey]?: BetterAuthModule };

/** Gathers Better Auth's dependencies from Ghost's settings, config and database. */
function betterAuthDependencies(): CreateAuthDeps {
  const config = require('../core/shared/config');
  const settingsCache = require('../core/shared/settings-cache');
  const urlUtils = require('../core/shared/url-utils').default;
  const { knex } = require('../core/server/data/db');
  const spamPrevention = require('../core/server/web/shared/middleware/api/spam-prevention');
  const { GhostMailer } = require('../core/server/lib/mail');
  const { t } = require('../core/shared/i18n');
  const { blogIcon } = require('../core/server/lib/image');
  const labs = require('../core/shared/labs');
  // Typed, so the compiler checks the sender accepts the message the plugin sends
  const {
    createSignInCodeEmail,
  }: typeof import('../core/server/auth/emails/sign-in-code') = require('../core/server/auth/emails/sign-in-code');
  const { CLIENT_IP_HEADER } = require('../core/server/auth/better-auth/client-ip');
  const { APP_TOKEN_PREFIX } = require('../core/server/auth/app-token-prefix');
  const adminCookies = require('../core/server/auth/admin-cookies');
  const staffStatus = require('../core/shared/staff-status');

  return {
    db: knex,
    secret: settingsCache.get('admin_session_secret'),
    sessionMaxAgeMs: config.get('admin:sessionMaxAgeMs'),
    urlUtils,
    password: security.password,
    logger: provideLogger(),
    limiters: {
      globalBlock: spamPrevention.globalBlock,
      globalReset: spamPrevention.globalReset,
      userLogin: spamPrevention.userLogin,
      userReset: spamPrevention.userReset,
      sendVerificationCode: spamPrevention.sendVerificationCode,
      userVerification: spamPrevention.userVerification,
      verificationEmail: spamPrevention.verificationEmail,
    },
    // Transitional: exists until the reset flow moves to Better Auth.
    // Delete when that flow handles the reset email and token itself.
    async sendPasswordResetEmail(email) {
      const passwordreset = require('../core/server/auth/passwordreset').default;
      const api = require('../core/server/api').endpoints;
      const token = await passwordreset.generateToken(email, api.settings);
      await passwordreset.sendResetNotification(token, api.mail);
    },
    // Only `true` turns it on, as in `auth/session`
    isStaffDeviceVerificationEnabled: () => config.get('security:staffDeviceVerification') === true,
    isEmailMfaRequired: () => settingsCache.get('require_email_mfa') === true,
    sendDeviceVerificationCode: createSignInCodeEmail({
      mailer: new GhostMailer(),
      t,
      getSiteTitle: () => settingsCache.get('title'),
      getSiteLogo: () =>
        blogIcon.getIconUrl({ absolute: true, fallbackToDefault: false }) ||
        'https://static.ghost.org/v4.0.0/images/ghost-orb-1.png',
      getSiteUrl: () => urlUtils.urlFor('home', true),
    }),
    getRequestOrigin: (headers) =>
      require('../core/server/auth/session').default.getOriginOfRequest({
        headers: Object.fromEntries(headers),
      }),
    apps: labs.isSet('apps'),
    cookieNames: {
      session: adminCookies.SESSION_COOKIE_NAME,
      device: adminCookies.DEVICE_COOKIE_NAME,
    },
    clientIpHeader: CLIENT_IP_HEADER,
    appTokenPrefix: APP_TOKEN_PREFIX,
    staffStatuses: {
      isActive: staffStatus.isActiveStaffStatus,
      warn: staffStatus.WARN_STAFF_STATUSES,
    },
    // Spike (P-PLA-407): served where the in-development tables exist, behind the labs flag
    staffTwoFactor: require('../core/server/data/schema/in-development').shouldCreateInDevelopmentTables()
      ? {
          isEnabled: () => labs.isSet('staffAuthenticatorApp'),
          getIssuer: () => settingsCache.get('title') || 'Ghost',
        }
      : undefined,
  };
}

/** Staff SSO's deps, async because config providers are discovered at boot (spike) */
async function staffSsoDependencies(): Promise<CreateAuthDeps['staffSso']> {
  const config = require('../core/shared/config');
  const { knex } = require('../core/server/data/db');
  const {
    buildStaffSso,
  }: typeof import('../core/server/auth/better-auth/staff-sso-boot') = require('../core/server/auth/better-auth/staff-sso-boot');
  return buildStaffSso({ sso: config.get('auth:sso'), db: knex, logger: provideLogger() });
}

/**
 * Starts Better Auth and returns its instance, which boot registers with the
 * legacy registry. `core/boot.js` calls it in initCore, after settings, which hold the
 * session secret, and only under `auth:engine: better-auth`; under legacy
 * nothing loads Better Auth.
 *
 * Every call in a thread returns the same instance, built and set up once:
 * Ghost boots more than once in one test process, and a later boot reuses it.
 * A failed setup fails boot.
 */
export async function startBetterAuth(): Promise<GhostAuth> {
  // Required here, not imported, so that under legacy nothing loads Better Auth
  const module = ((globalThis as ModuleSlot)[moduleKey] ??= require('../shared/better-auth')
    .betterAuth as BetterAuthModule);
  return module.start({ ...betterAuthDependencies(), staffSso: await staffSsoDependencies() });
}
