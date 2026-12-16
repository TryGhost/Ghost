/**
 * The names of the staff session and device-trust cookies under `auth:engine: better-auth`,
 * before any `__Host-` or `__Secure-` prefix. The session cookie has the legacy session's name.
 */
export const SESSION_COOKIE_NAME = 'ghost-admin-api-session';
export const DEVICE_COOKIE_NAME = 'ghost-admin-device';
/** twoFactor's pending sign-in and the device it trusts, for authenticator apps */
export const TWO_FACTOR_COOKIE_NAME = 'ghost-admin-two-factor';
export const TWO_FACTOR_TRUST_COOKIE_NAME = 'ghost-admin-two-factor-trust';
