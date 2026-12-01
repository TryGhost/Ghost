/**
 * Better Auth endpoint paths Ghost refers to, relative to `basePath`. A
 * mistyped path never matches and fails silently, so every matcher, limiter
 * and disabled path reads them from here. Plugin paths are listed ahead of
 * the plugins that serve them.
 */
export const ROUTES = {
  signInEmail: '/sign-in/email',
  signInSocial: '/sign-in/social',
  signOut: '/sign-out',
  signUpEmail: '/sign-up/email',
  updateUser: '/update-user',
  changeEmail: '/change-email',
  deleteUser: '/delete-user',
  changePassword: '/change-password',
  verifyPassword: '/verify-password',
  requestPasswordReset: '/request-password-reset',
  resetPassword: '/reset-password',
  // magicLink plugin
  signInMagicLink: '/sign-in/magic-link',
  magicLinkVerify: '/magic-link/verify',
  // passkey plugin
  passkeyVerifyAuthentication: '/passkey/verify-authentication',
  // twoFactor plugin (authenticator apps): sign-in's code steps, and ghostStaffTwoFactor's own
  twoFactorVerifyTotp: '/two-factor/verify-totp',
  twoFactorVerifyBackupCode: '/two-factor/verify-backup-code',
  twoFactorStatus: '/two-factor/status',
  twoFactorSetup: '/two-factor/setup',
  twoFactorSetupVerify: '/two-factor/setup/verify',
  twoFactorBackupCodes: '/two-factor/backup-codes',
  twoFactorDisable: '/two-factor/disable',
  // ghostDeviceVerification plugin
  deviceVerificationSend: '/device-verification/send',
  deviceVerificationVerify: '/device-verification/verify',
} as const;

/** ghostDeviceVerification's paths, which an unverified session may use */
export const DEVICE_VERIFICATION_PREFIX = '/device-verification/';

/** `@better-auth/sso` callback paths, which carry a provider id */
export const SSO_PREFIX = '/sso/';

/** Authenticator-app paths, served only while the `staffAuthenticatorApp` flag is on */
export const TWO_FACTOR_PREFIX = '/two-factor/';
