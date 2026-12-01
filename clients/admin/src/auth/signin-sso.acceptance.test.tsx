import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import {
  fakeAdminEndpoint,
  fakeSetupStatus,
  renderAdminApp,
  signedOut,
  siteResponse,
} from '@test-utils/acceptance';
import { authScreen } from './auth.screen';
import { leaveAdmin } from './team-sso';

vi.mock('./team-sso', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./team-sso')>()),
  leaveAdmin: vi.fn(),
}));

const SIGNIN_REDIRECT_KEY = 'ghost-signin-redirect';
const ssoButton = () => page.getByRole('button', { name: 'Sign in with SSO' });

/** Signed out, on a server whose `/site/` says how staff sign in */
function signedOutWith(auth?: unknown) {
  const site = siteResponse();
  if (auth !== undefined) {
    Object.assign(site.site, { auth });
  }
  const options = signedOut();
  return { ...options, boot: { ...options.boot, browseSite: { response: site } } };
}

const teamSso = (enabled: boolean) => ({ engine: 'better-auth', methods: { sso: { enabled } } });

beforeEach(() => {
  vi.mocked(leaveAdmin).mockClear();
  window.sessionStorage.clear();
});

afterEach(() => {
  window.history.replaceState(null, '', window.location.pathname);
});

it('offers no SSO on an older server, which sends no auth', async () => {
  fakeSetupStatus();
  await renderAdminApp('/signin', signedOutWith());

  await expect.element(authScreen.signInButton()).toBeVisible();
  await expect.element(ssoButton()).not.toBeInTheDocument();
});

it('offers no SSO when Team SSO is off', async () => {
  fakeSetupStatus();
  await renderAdminApp('/signin', signedOutWith(teamSso(false)));

  await expect.element(authScreen.signInButton()).toBeVisible();
  await expect.element(ssoButton()).not.toBeInTheDocument();
});

it('sends the browser to the identity provider, coming back to the remembered route', async () => {
  fakeSetupStatus();
  window.sessionStorage.setItem(SIGNIN_REDIRECT_KEY, '/tags');
  const start = fakeAdminEndpoint('POST', '/auth/sign-in/sso', {
    url: 'https://idp.example.com/authorize?state=abc',
    redirect: true,
  });
  await renderAdminApp('/signin', signedOutWith(teamSso(true)));

  await ssoButton().click();

  await expect
    .poll(() => vi.mocked(leaveAdmin).mock.calls)
    .toEqual([['https://idp.example.com/authorize?state=abc']]);
  const admin = `${window.location.origin}${window.location.pathname}`;
  expect(start.requests[0]?.body).toEqual({
    callbackURL: `${admin}#/tags`,
    errorCallbackURL: `${admin}#/signin`,
  });
});

it('shows why the server refused the sign-in, and clears it from the address', async () => {
  fakeSetupStatus();
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}?error=SSO_ACCOUNT_NOT_FOUND&error_description=x`,
  );
  await renderAdminApp('/signin', signedOutWith(teamSso(true)));

  await expect
    .element(
      authScreen.text(
        "There's no staff user with that email address. Ask an Administrator to invite you.",
      ),
    )
    .toBeVisible();
  await expect.poll(() => window.location.search).toBe('');
});

it('falls back to a general message for an error it does not know', async () => {
  fakeSetupStatus();
  window.history.replaceState(null, '', `${window.location.pathname}?error=invalid_state`);
  await renderAdminApp('/signin', signedOutWith(teamSso(true)));

  await expect
    .element(authScreen.text("Single sign-on didn't work. Please try again."))
    .toBeVisible();
});
