import logging from '@tryghost/logging';
import * as security from '@tryghost/security';
import { defineService } from '../../../support/define-service';
import { createAuth, type GhostAuth } from './create-auth';
import { createSignInCodeEmail } from '../emails/sign-in-code';
import { createTwoFactorNoticeEmail } from '../emails/two-factor-notice';
import { shouldCreateInDevelopmentTables } from '../../data/schema/in-development';

export type { GhostAuth } from './create-auth';

// Boot initializes this after settings, which follows the database, and only
// when auth:engine is better-auth
export default defineService('Better Auth', async (): Promise<GhostAuth> => {
  const config = require('../../../shared/config');
  const settingsCache = require('../../../shared/settings-cache');
  const urlUtils = require('../../../shared/url-utils').default;
  const { knex } = require('../../data/db');
  const spamPrevention = require('../../web/shared/middleware/api/spam-prevention');
  const { GhostMailer } = require('../../lib/mail');
  const { t } = require('../../../shared/i18n');
  const { blogIcon } = require('../../lib/image');
  const labs = require('../../../shared/labs');

  const emailDeps = {
    mailer: new GhostMailer(),
    t,
    getSiteTitle: () => settingsCache.get('title'),
    getSiteLogo: () =>
      blogIcon.getIconUrl({ absolute: true, fallbackToDefault: false }) ||
      'https://static.ghost.org/v4.0.0/images/ghost-orb-1.png',
    getSiteUrl: () => urlUtils.urlFor('home', true),
  };

  const auth = createAuth({
    db: knex,
    secret: settingsCache.get('admin_session_secret'),
    sessionMaxAgeMs: config.get('admin:sessionMaxAgeMs'),
    urlUtils,
    password: security.password,
    logger: logging,
    limiters: {
      globalBlock: spamPrevention.globalBlock,
      globalReset: spamPrevention.globalReset,
      userLogin: spamPrevention.userLogin,
      userReset: spamPrevention.userReset,
      sendVerificationCode: spamPrevention.sendVerificationCode,
      userVerification: spamPrevention.userVerification,
      verificationEmail: spamPrevention.verificationEmail,
    },
    // The legacy reset email and token, until the reset flow moves (plan Phase 2)
    async sendPasswordResetEmail(email) {
      const passwordreset = require('../passwordreset').default;
      const api = require('../../api').endpoints;
      const token = await passwordreset.generateToken(email, api.settings);
      await passwordreset.sendResetNotification(token, api.mail);
    },
    // Only `true` turns it on, as in `auth/session`
    isStaffDeviceVerificationEnabled: () => config.get('security:staffDeviceVerification') === true,
    isEmailMfaRequired: () => settingsCache.get('require_email_mfa') === true,
    sendDeviceVerificationCode: createSignInCodeEmail(emailDeps),
    getRequestOrigin: (headers) =>
      require('../session').default.getOriginOfRequest({ headers: Object.fromEntries(headers) }),
    apps: labs.isSet('apps'),
    // `user_two_factors` is in development, so only where it exists
    ...(shouldCreateInDevelopmentTables()
      ? {
          staffTwoFactor: {
            isEnabled: () => labs.isSet('staffAuthenticatorApp'),
            isRequired: () => settingsCache.get('require_two_factor') === true,
            getIssuer: () => settingsCache.get('title') || 'Ghost',
            codeLimiter: spamPrevention.userTwoFactor,
            sendNotice: createTwoFactorNoticeEmail(emailDeps),
          },
        }
      : {}),
  });
  // betterAuth() defers its setup to this promise; awaiting it fails boot, not the first request
  await auth.$context;
  return auth;
});
