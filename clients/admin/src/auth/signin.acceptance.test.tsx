import { beforeEach, expect, it, vi } from 'vitest';
import {
  currentRoute,
  fakeAdminEndpoint,
  fakeSetupStatus,
  plainText,
  renderAdminApp,
  signedOut,
} from '@test-utils/acceptance';
import { authScreen } from './auth.screen';
import { reloadAdmin } from './reload';

vi.mock('./reload', () => ({ reloadAdmin: vi.fn() }));

const SIGNIN_REDIRECT_KEY = 'ghost-signin-redirect';

const ghostError = (status: number, error: Record<string, unknown>) =>
  [{ errors: [error] }, { status }] as const;

beforeEach(() => {
  vi.mocked(reloadAdmin).mockClear();
  window.sessionStorage.clear();
});

it('serves sign in from React', async () => {
  fakeSetupStatus();
  await renderAdminApp('/signin', signedOut());

  await expect.element(authScreen.emailInput()).toBeVisible();
  await expect.element(authScreen.signInButton()).toBeVisible();
});

it('paints the sign in button with the site accent colour', async () => {
  fakeSetupStatus();
  await renderAdminApp('/signin', signedOut());

  // The site fixture's #FF1A75, not Shade's #ff0095 fallback.
  await expect.element(authScreen.signInButton()).toHaveStyle({
    backgroundColor: 'rgb(255, 26, 117)',
  });
});

it('sends a signed-out visitor to sign in and remembers where they were going', async () => {
  fakeSetupStatus();
  await renderAdminApp('/settings/newsletters?verifyEmail=abc', signedOut());

  await expect.poll(currentRoute).toBe('/signin');
  expect(window.sessionStorage.getItem(SIGNIN_REDIRECT_KEY)).toBe(
    '/settings/newsletters?verifyEmail=abc',
  );
});

it('remembers the latest route a signed-out visitor asked for', async () => {
  fakeSetupStatus();
  window.sessionStorage.setItem(SIGNIN_REDIRECT_KEY, '/tags');
  await renderAdminApp('/members', signedOut());

  await expect.poll(currentRoute).toBe('/signin');
  expect(window.sessionStorage.getItem(SIGNIN_REDIRECT_KEY)).toBe('/members');
});

it('sends every auth screen to setup on a site that is not set up', async () => {
  fakeSetupStatus({ status: false });
  await renderAdminApp('/signin', signedOut());

  await expect.poll(currentRoute).toBe('/setup');
});

it('signs in and reloads onto the route the visitor was going to', async () => {
  fakeSetupStatus();
  window.sessionStorage.setItem(SIGNIN_REDIRECT_KEY, '/tags');
  const sessionApi = fakeAdminEndpoint('POST', '/session/', plainText('Created'), {
    status: 201,
    contentType: 'text/plain; charset=utf-8',
  });
  await renderAdminApp('/signin', signedOut());

  await authScreen.signIn('owner@example.com', 'correct horse battery');

  await expect.poll(() => vi.mocked(reloadAdmin).mock.calls).toEqual([['/tags']]);
  expect(sessionApi.lastRequest?.body).toEqual({
    username: 'owner@example.com',
    password: 'correct horse battery',
  });
  expect(window.sessionStorage.getItem(SIGNIN_REDIRECT_KEY)).toBeNull();
});

it('asks for the whole form before signing in', async () => {
  fakeSetupStatus();
  await renderAdminApp('/signin', signedOut());

  await authScreen.signInButton().click();

  await expect.element(authScreen.text('Please fill out the form to sign in.')).toBeVisible();
  await expect.element(authScreen.retryButton()).toBeVisible();
  await expect.element(authScreen.emailInput()).toHaveAttribute('aria-invalid', 'true');
  await expect.element(authScreen.passwordInput()).toHaveAttribute('aria-invalid', 'true');
});

it('marks the password when Core rejects it', async () => {
  fakeSetupStatus();
  fakeAdminEndpoint(
    'POST',
    '/session/',
    ...ghostError(422, {
      type: 'ValidationError',
      code: 'PASSWORD_INCORRECT',
      message: 'Your password is incorrect.',
      context: 'Your password is incorrect.',
    }),
  );
  await renderAdminApp('/signin', signedOut());

  await authScreen.signIn('owner@example.com', 'wrong password here');

  await expect.element(authScreen.text('Your password is incorrect.')).toBeVisible();
  await expect.element(authScreen.passwordInput()).toHaveAttribute('aria-invalid', 'true');
  await expect.element(authScreen.emailInput()).not.toHaveAttribute('aria-invalid');
  await expect.element(authScreen.retryButton()).toBeVisible();

  await authScreen.passwordInput().click();
  await expect
    .poll(
      () =>
        getComputedStyle(authScreen.passwordInput().element().closest('[data-slot="input-group"]')!)
          .borderColor,
    )
    .toBe(getComputedStyle(authScreen.text('Your password is incorrect.').element()).color);
});

it('shows the full rate-limit message', async () => {
  fakeSetupStatus();
  fakeAdminEndpoint(
    'POST',
    '/session/',
    ...ghostError(429, {
      type: 'TooManyRequestsError',
      message:
        'Too many login attempts. Please wait 10 minutes before trying again, or reset your password.',
      context: 'Too many login attempts.',
    }),
  );
  await renderAdminApp('/signin', signedOut());

  await authScreen.signIn('owner@example.com', 'correct horse battery');

  await expect
    .element(
      authScreen.text(
        'Too many login attempts. Please wait 10 minutes before trying again, or reset your password.',
      ),
    )
    .toBeVisible();
});

it('asks for a refresh when Ghost has been upgraded', async () => {
  fakeSetupStatus();
  fakeAdminEndpoint(
    'POST',
    '/session/',
    ...ghostError(400, {
      type: 'VersionMismatchError',
      message: 'Client request for v5 does not match server v6',
    }),
  );
  await renderAdminApp('/signin', signedOut());

  await authScreen.signIn('owner@example.com', 'correct horse battery');

  await expect
    .element(
      authScreen.text(
        'Ghost has been upgraded, please copy any unsaved data and refresh the page to continue.',
      ),
    )
    .toBeVisible();
  expect(reloadAdmin).not.toHaveBeenCalled();
});

it.each([
  ['2FA_TOKEN_REQUIRED', '2FA confirmation'],
  ['2FA_NEW_DEVICE_DETECTED', 'Verify it’s really you'],
])('asks for the emailed code when Core answers %s', async (code, heading) => {
  fakeSetupStatus();
  fakeAdminEndpoint(
    'POST',
    '/session/',
    ...ghostError(403, {
      type: 'Needs2FAError',
      code,
      message: 'User must verify session to login.',
      context:
        'A 6-digit sign-in verification code has been sent to your email to keep your account safe.',
    }),
  );
  await renderAdminApp('/signin', signedOut());

  await authScreen.signIn('owner@example.com', 'correct horse battery');

  await expect.poll(currentRoute).toBe('/signin/verify');
  await expect.element(authScreen.heading(heading)).toBeVisible();
  expect(reloadAdmin).not.toHaveBeenCalled();
});

it('explains that a locked account has been sent a reset email', async () => {
  fakeSetupStatus();
  fakeAdminEndpoint(
    'POST',
    '/session/',
    ...ghostError(401, {
      type: 'PasswordResetRequiredError',
      message:
        'For security, you need to create a new password. An email has been sent to you with instructions!',
    }),
  );
  await renderAdminApp('/signin', signedOut());

  await authScreen.signIn('owner@example.com', 'correct horse battery');

  await expect.element(authScreen.heading('Update your password.')).toBeVisible();
  await expect(authScreen.signInButton()).toHaveCount(0);
});

it('needs a valid email before sending a password reset', async () => {
  fakeSetupStatus();
  await renderAdminApp('/signin', signedOut());

  await authScreen.forgotButton().click();

  await expect
    .element(authScreen.text('We need your email address to reset your password.'))
    .toBeVisible();
  await expect.element(authScreen.emailInput()).toHaveAttribute('aria-invalid', 'true');
});

it('sends a password reset email for the entered address', async () => {
  fakeSetupStatus();
  const resetApi = fakeAdminEndpoint('POST', '/authentication/password_reset/', {
    password_reset: [{ message: 'Check your email for further instructions.' }],
  });
  await renderAdminApp('/signin', signedOut());

  await authScreen.emailInput().fill('owner@example.com');
  await authScreen.forgotButton().click();

  await expect
    .element(
      authScreen.text(
        "If that email address belongs to a staff user, we've sent password reset instructions.",
      ),
    )
    .toBeVisible();
  expect(resetApi.lastRequest?.body).toEqual({ password_reset: [{ email: 'owner@example.com' }] });
});

it('shows the error from an older server that rejects an unknown email', async () => {
  fakeSetupStatus();
  fakeAdminEndpoint(
    'POST',
    '/authentication/password_reset/',
    ...ghostError(404, { type: 'NotFoundError', message: 'User not found.' }),
  );
  await renderAdminApp('/signin', signedOut());

  await authScreen.emailInput().fill('nobody@example.com');
  await authScreen.forgotButton().click();

  await expect.element(authScreen.text('User not found.')).toBeVisible();
  await expect.element(authScreen.emailInput()).not.toHaveAttribute('aria-invalid');
});

it('reports a failure without an answer from Ghost as a server problem', async () => {
  fakeSetupStatus();
  fakeAdminEndpoint('POST', '/session/', plainText('<html>Bad Gateway</html>'), {
    status: 502,
    contentType: 'text/html',
  });
  await renderAdminApp('/signin', signedOut());

  await authScreen.signIn('owner@example.com', 'correct horse battery');

  await expect.element(authScreen.text('There was a problem on the server.')).toBeVisible();
  await expect.element(authScreen.retryButton()).toBeVisible();
});
