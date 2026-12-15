import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { siteResponse } from '@tryghost/test-data';
import type { SiteAuth } from '@tryghost/admin-x-framework/api/site';
import {
  type RenderAdminAppOptions,
  currentRoute,
  fakeAdminEndpoint,
  fakeSetupStatus,
  plainText,
  renderAdminApp,
  signedOut,
} from '@test-utils/acceptance';
import { authScreen } from './auth.screen';
import { leaveAdmin } from './leave-admin';
import { reloadAdmin } from './reload';

vi.mock('./reload', () => ({ reloadAdmin: vi.fn() }));
vi.mock('./leave-admin', () => ({ leaveAdmin: vi.fn() }));

/**
 * Spike (P-PLA-407): the sign-in screens against both clients. Each case
 * fakes the server the way that client calls it, so one spec covers the
 * screens' contract on the Ghost client (compatibility routes) and the
 * Better Auth client (native routes under /auth/).
 */

const SIGNIN_REDIRECT_KEY = 'ghost-signin-redirect';

const auth = (
  overrides: Partial<SiteAuth> & { sso?: SiteAuth['methods']['sso'] } = {},
): SiteAuth => ({
  engine: 'better-auth',
  client: overrides.client ?? 'better-auth',
  methods: {
    sso: overrides.sso ?? { enabled: false, required: false, recovery: false },
    totp: overrides.methods?.totp ?? false,
  },
});

/** Signed out, on a server that sends `auth` (or none: an older server). */
function signedOutWith(siteAuth: SiteAuth | undefined): RenderAdminAppOptions {
  const site = siteResponse();
  const response = siteAuth ? { site: { ...site.site, auth: siteAuth } } : site;
  return { boot: { ...signedOut().boot, browseSite: { response } } };
}

const betterAuthError = (status: number, code: string, message: string) =>
  [{ code, message }, { status }] as const;

type ServerFakes = {
  site: SiteAuth | undefined;
  signInSucceeds(): ReturnType<typeof fakeAdminEndpoint>;
  signInWrongPassword(): void;
  signInNeedsEmailCode(): void;
  verifyEmailCode(): ReturnType<typeof fakeAdminEndpoint>;
};

const clients: Record<'ghost' | 'better-auth', ServerFakes> = {
  ghost: {
    site: auth({ client: 'ghost' }),
    signInSucceeds: () =>
      fakeAdminEndpoint('POST', '/session/', plainText('Created'), {
        status: 201,
        contentType: 'text/plain; charset=utf-8',
      }),
    signInWrongPassword: () => {
      fakeAdminEndpoint(
        'POST',
        '/session/',
        { errors: [{ type: 'ValidationError', message: 'Your email or password is incorrect.' }] },
        { status: 422 },
      );
    },
    signInNeedsEmailCode: () => {
      fakeAdminEndpoint(
        'POST',
        '/session/',
        {
          errors: [
            {
              type: 'Needs2FAError',
              code: '2FA_NEW_DEVICE_DETECTED',
              message: 'User must verify session to login.',
            },
          ],
        },
        { status: 403 },
      );
    },
    verifyEmailCode: () =>
      fakeAdminEndpoint('PUT', '/session/verify/', plainText('OK'), {
        contentType: 'text/plain; charset=utf-8',
      }),
  },
  'better-auth': {
    site: auth({ client: 'better-auth' }),
    signInSucceeds: () =>
      fakeAdminEndpoint('POST', '/auth/sign-in/email', {
        redirect: false,
        user: { id: '1', email: 'owner@example.com' },
      }),
    signInWrongPassword: () => {
      fakeAdminEndpoint(
        'POST',
        '/auth/sign-in/email',
        ...betterAuthError(401, 'INVALID_EMAIL_OR_PASSWORD', 'Invalid email or password'),
      );
    },
    signInNeedsEmailCode: () => {
      // ghostDeviceVerification answers with an error, not twoFactorRedirect
      fakeAdminEndpoint(
        'POST',
        '/auth/sign-in/email',
        ...betterAuthError(403, '2FA_NEW_DEVICE_DETECTED', 'User must verify session to login.'),
      );
    },
    verifyEmailCode: () =>
      fakeAdminEndpoint('POST', '/auth/device-verification/verify', { status: true }),
  },
};

beforeEach(() => {
  vi.mocked(reloadAdmin).mockClear();
  vi.mocked(leaveAdmin).mockClear();
  window.sessionStorage.clear();
  fakeSetupStatus();
});

describe.each(Object.keys(clients) as Array<keyof typeof clients>)('the %s client', (kind) => {
  const server = clients[kind];

  it('signs in and reloads onto the remembered route', async () => {
    window.sessionStorage.setItem(SIGNIN_REDIRECT_KEY, '/tags');
    const signIn = server.signInSucceeds();
    await renderAdminApp('/signin', signedOutWith(server.site));

    await authScreen.signIn('owner@example.com', 'correct horse battery');

    await expect.poll(() => vi.mocked(reloadAdmin).mock.calls).toEqual([['/tags']]);
    expect(signIn.lastRequest?.body).toMatchObject(
      kind === 'ghost'
        ? { username: 'owner@example.com', password: 'correct horse battery' }
        : { email: 'owner@example.com', password: 'correct horse battery' },
    );
  });

  it('shows a rejected password', async () => {
    server.signInWrongPassword();
    await renderAdminApp('/signin', signedOutWith(server.site));

    await authScreen.signIn('owner@example.com', 'wrong password here');

    await expect.element(authScreen.retryButton()).toBeVisible();
    // Better Auth doesn't say which field is wrong, so both are marked
    if (kind === 'better-auth') {
      await expect.element(authScreen.text('Invalid email or password')).toBeVisible();
      await expect.element(authScreen.passwordInput()).toHaveAttribute('aria-invalid', 'true');
      await expect.element(authScreen.emailInput()).toHaveAttribute('aria-invalid', 'true');
    } else {
      await expect.element(authScreen.text('Your email or password is incorrect.')).toBeVisible();
    }
  });

  it('asks for the emailed code, then verifies it', async () => {
    server.signInNeedsEmailCode();
    const verify = server.verifyEmailCode();
    await renderAdminApp('/signin', signedOutWith(server.site));

    await authScreen.signIn('owner@example.com', 'correct horse battery');
    await expect.element(authScreen.heading('Verify it’s really you')).toBeVisible();
    // A full code submits itself
    await authScreen.codeInput().fill('123456');

    await expect.poll(() => vi.mocked(reloadAdmin).mock.calls).toEqual([['/']]);
    expect(verify.lastRequest?.body).toEqual(
      kind === 'ghost' ? { token: '123456' } : { code: '123456' },
    );
  });

  it('sends a password reset through Ghost’s endpoint on both clients', async () => {
    const reset = fakeAdminEndpoint('POST', '/authentication/password_reset/', {
      password_reset: [{ message: 'Check your email for further instructions.' }],
    });
    await renderAdminApp('/signin', signedOutWith(server.site));

    await authScreen.emailInput().fill('owner@example.com');
    await authScreen.forgotButton().click();

    await expect
      .element(
        authScreen.text(
          "If that email address belongs to a staff user, we've sent password reset instructions.",
        ),
      )
      .toBeVisible();
    expect(reset.lastRequest?.body).toEqual({ password_reset: [{ email: 'owner@example.com' }] });
  });
});

describe('an older server, which sends no auth', () => {
  it('keeps the Ghost client and offers no SSO', async () => {
    const signIn = clients.ghost.signInSucceeds();
    await renderAdminApp('/signin', signedOutWith(undefined));

    await authScreen.signIn('owner@example.com', 'correct horse battery');

    await expect.poll(() => vi.mocked(reloadAdmin).mock.calls).toEqual([['/']]);
    expect(signIn.requests).toHaveLength(1);
    await expect(page.getByRole('button', { name: 'Sign in with SSO' })).toHaveCount(0);
  });
});

describe('authenticator apps (Better Auth client)', () => {
  const totpSite = auth({
    methods: { sso: { enabled: false, required: false, recovery: false }, totp: true },
  });

  async function reachTotpStep() {
    fakeAdminEndpoint('POST', '/auth/sign-in/email', {
      twoFactorRedirect: true,
      twoFactorMethods: ['totp'],
    });
    await renderAdminApp('/signin', signedOutWith(totpSite));
    await authScreen.signIn('owner@example.com', 'correct horse battery');
    await expect.element(authScreen.heading('Two-factor authentication')).toBeVisible();
  }

  it('asks for the app code, never an emailed one', async () => {
    const verify = fakeAdminEndpoint('POST', '/auth/two-factor/verify-totp', {
      token: null,
      user: { id: '1' },
    });
    await reachTotpStep();

    await expect(page.getByRole('button', { name: 'Resend' })).toHaveCount(0);
    await page.getByLabelText('Authentication code').fill('246810');
    await page.getByLabelText('Trust this device').click();
    await authScreen.verifyButton().click();

    await expect.poll(() => vi.mocked(reloadAdmin).mock.calls).toEqual([['/']]);
    expect(verify.lastRequest?.body).toEqual({ code: '246810', trustDevice: true });
  });

  it('says a wrong app code is incorrect', async () => {
    fakeAdminEndpoint(
      'POST',
      '/auth/two-factor/verify-totp',
      ...betterAuthError(401, 'INVALID_CODE', 'Invalid code'),
    );
    await reachTotpStep();

    await page.getByLabelText('Authentication code').fill('000000');
    await authScreen.verifyButton().click();

    await expect.element(authScreen.text('That code is incorrect.')).toBeVisible();
  });

  it('takes a backup code instead', async () => {
    const backup = fakeAdminEndpoint('POST', '/auth/two-factor/verify-backup-code', {
      token: null,
      user: { id: '1' },
    });
    await reachTotpStep();

    await page.getByRole('button', { name: 'Use a backup code' }).click();
    await page.getByLabelText('Backup code').fill('abcde-12345');
    await authScreen.verifyButton().click();

    await expect.poll(() => vi.mocked(reloadAdmin).mock.calls).toEqual([['/']]);
    expect(backup.lastRequest?.body).toEqual({ code: 'abcde-12345', trustDevice: false });
  });

  it('goes back to sign in when the pending sign-in has expired', async () => {
    fakeAdminEndpoint(
      'POST',
      '/auth/two-factor/verify-totp',
      ...betterAuthError(401, 'INVALID_TWO_FACTOR_COOKIE', 'Invalid two factor cookie'),
    );
    await reachTotpStep();

    await page.getByLabelText('Authentication code').fill('246810');
    await authScreen.verifyButton().click();

    await expect.poll(currentRoute).toBe('/signin');
  });
});

describe('SSO (Better Auth client)', () => {
  const ssoSite = (required = false, recovery = required) =>
    auth({ sso: { enabled: true, required, recovery } });

  it('offers SSO beside the password, and returns to the remembered route', async () => {
    window.sessionStorage.setItem(SIGNIN_REDIRECT_KEY, '/tags');
    const start = fakeAdminEndpoint('POST', '/auth/sign-in/sso', {
      url: 'https://idp.example.com/authorize?client_id=ghost',
      redirect: true,
    });
    await renderAdminApp('/signin', signedOutWith(ssoSite()));

    await expect.element(authScreen.passwordInput()).toBeVisible();
    await page.getByRole('button', { name: 'Sign in with SSO' }).click();

    await expect
      .poll(() => vi.mocked(leaveAdmin).mock.calls)
      .toEqual([['https://idp.example.com/authorize?client_id=ghost']]);
    const body = start.lastRequest?.body as Record<string, string>;
    expect(body.providerId).toBe('ghost');
    expect(body.callbackURL).toMatch(/\/ghost\/#\/tags$/);
    expect(body.errorCallbackURL).toMatch(/\/ghost\/#\/signin$/);
  });

  it.each([
    [
      'SSO_ACCOUNT_NOT_FOUND',
      'There’s no staff user with that email address. Ask an Administrator to invite you.',
    ],
    [
      'SSO_EMAIL_DOMAIN_NOT_ALLOWED',
      'That account’s email address isn’t in the domain this site signs in with.',
    ],
    ['ACCOUNT_SUSPENDED', 'Your account was suspended.'],
    ['invalid_state', 'Single sign-on didn’t work. Please try again.'],
  ])('shows the %s error the provider round trip came back with, once', async (code, message) => {
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}?error=${code}&error_description=x#/signin`,
    );
    await renderAdminApp('/signin', signedOutWith(ssoSite()));

    await expect.element(authScreen.text(message)).toBeVisible();
    expect(window.location.search).toBe('');
  });

  it('hides the password form when SSO is required, leaving the Owner’s recovery code', async () => {
    const recover = fakeAdminEndpoint('POST', '/auth/sso-recovery/sign-in', { user: { id: '1' } });
    await renderAdminApp('/signin', signedOutWith(ssoSite(true)));

    await expect.element(page.getByRole('button', { name: 'Sign in with SSO' })).toBeVisible();
    await expect(authScreen.passwordInput()).toHaveCount(0);
    await expect(authScreen.forgotButton()).toHaveCount(0);

    await page.getByRole('button', { name: 'Use a recovery code' }).click();
    await page.getByLabelText('Email address').fill('owner@example.com');
    await page.getByLabelText('Password').fill('correct horse battery');
    await page.getByLabelText('Recovery code').fill('abcd-efgh-jkmn-pqrs');
    await authScreen.signInButton().click();

    await expect.poll(() => vi.mocked(reloadAdmin).mock.calls).toEqual([['/']]);
    expect(recover.lastRequest?.body).toEqual({
      email: 'owner@example.com',
      password: 'correct horse battery',
      code: 'abcd-efgh-jkmn-pqrs',
    });
  });

  it('offers no recovery code where the provider is managed in config', async () => {
    await renderAdminApp('/signin', signedOutWith(ssoSite(true, false)));

    await expect.element(page.getByRole('button', { name: 'Sign in with SSO' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Use a recovery code' })).toHaveCount(0);
  });

  it('shows a refused recovery code', async () => {
    fakeAdminEndpoint(
      'POST',
      '/auth/sso-recovery/sign-in',
      ...betterAuthError(
        401,
        'INVALID_RECOVERY_CREDENTIALS',
        'Your email, password or recovery code is incorrect.',
      ),
    );
    await renderAdminApp('/signin', signedOutWith(ssoSite(true)));

    await page.getByRole('button', { name: 'Use a recovery code' }).click();
    await page.getByLabelText('Email address').fill('owner@example.com');
    await page.getByLabelText('Password').fill('nope');
    await page.getByLabelText('Recovery code').fill('abcd-efgh-jkmn-pqrs');
    await authScreen.signInButton().click();

    await expect
      .element(authScreen.text('Your email, password or recovery code is incorrect.'))
      .toBeVisible();
  });

  it('switches to SSO when the server says it became required', async () => {
    fakeAdminEndpoint(
      'POST',
      '/auth/sign-in/email',
      ...betterAuthError(403, 'SSO_REQUIRED', 'Sign in with your organization’s single sign-on.'),
    );
    await renderAdminApp('/signin', signedOutWith(ssoSite(false)));

    await authScreen.signIn('owner@example.com', 'correct horse battery');

    await expect
      .element(authScreen.text('Sign in with your organization’s single sign-on.'))
      .toBeVisible();
    await expect(authScreen.passwordInput()).toHaveCount(0);
  });
});
