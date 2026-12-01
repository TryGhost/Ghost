/**
 * Team SSO on the sign-in screen. A placeholder until the January design:
 * one plain button, and the refusals Better Auth redirects back with.
 */

// Codes from the server's resolveUser, staff status rules and the provider
const MESSAGES: Record<string, string> = {
  SSO_ACCOUNT_NOT_FOUND:
    "There's no staff user with that email address. Ask an Administrator to invite you.",
  SSO_EMAIL_DOMAIN_NOT_ALLOWED:
    "That account's email address isn't in the domain this site signs in with.",
  SSO_EMAIL_NOT_VERIFIED: "Your identity provider hasn't verified that email address.",
  SSO_ACCOUNT_MISMATCH:
    'That email address belongs to a different account at your identity provider. Ask the site Owner for help.',
  ACCOUNT_SUSPENDED: 'Your account was suspended.',
  access_denied: 'Single sign-on was cancelled.',
};

const FALLBACK = "Single sign-on didn't work. Please try again.";

export function describeTeamSsoError(code: string): string {
  return Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : FALLBACK;
}

/**
 * The refusal in the address, which Better Auth puts before the hash
 * (`/ghost/?error=CODE#/signin`), or null.
 */
export function readTeamSsoError(location: Location = window.location): string | null {
  return new URLSearchParams(location.search).get('error');
}

/** Removes the refusal from the address, so a reload doesn't show it again. */
export function clearTeamSsoError(location: Location = window.location): void {
  const params = new URLSearchParams(location.search);
  params.delete('error');
  params.delete('error_description');
  const search = params.toString();
  window.history.replaceState(
    window.history.state,
    '',
    `${location.pathname}${search ? `?${search}` : ''}${location.hash}`,
  );
}

/** Where Better Auth sends the browser back to: Admin, at a route */
export function adminUrlAt(route: string, location: Location = window.location): string {
  return `${location.origin}${location.pathname}#${route}`;
}

/** Leaves Admin for the identity provider. Its own module, so tests can replace it. */
export function leaveAdmin(url: string): void {
  window.location.assign(url);
}
