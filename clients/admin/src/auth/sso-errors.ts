/**
 * Errors the identity provider round trip comes back with, as `?error=` on
 * the admin URL (Better Auth puts it before the `#/signin` hash). Codes from
 * Ghost's `resolveUser` and lifecycle hooks, then OAuth's own, then a default.
 */
const SSO_ERRORS: Record<string, string> = {
  SSO_ACCOUNT_NOT_FOUND:
    'There’s no staff user with that email address. Ask an Administrator to invite you.',
  SSO_EMAIL_DOMAIN_NOT_ALLOWED:
    'That account’s email address isn’t in the domain this site signs in with.',
  SSO_EMAIL_NOT_VERIFIED: 'Your identity provider hasn’t verified that email address.',
  SSO_ACCOUNT_MISMATCH:
    'That email address belongs to a different account at your identity provider. Ask the site Owner for help.',
  ACCOUNT_SUSPENDED: 'Your account was suspended.',
  access_denied: 'Single sign-on was cancelled.',
};
export const SSO_ERROR_DEFAULT = 'Single sign-on didn’t work. Please try again.';

/** The text for the error an SSO round trip came back with, or '' when there was none. */
export function readSsoError(): string {
  const code = new URLSearchParams(window.location.search).get('error');
  if (!code) {
    return '';
  }
  return Object.hasOwn(SSO_ERRORS, code) ? SSO_ERRORS[code] : SSO_ERROR_DEFAULT;
}

/** Takes the error off the address, so a reload doesn't show it again. */
export function clearSsoError(): void {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('error')) {
    return;
  }
  params.delete('error');
  params.delete('error_description');
  const search = params.toString();
  window.history.replaceState(
    window.history.state,
    '',
    `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`,
  );
}
