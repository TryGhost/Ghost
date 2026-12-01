import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { reloadAdmin } from './reload';

// A made-up base32 key, split so it doesn't read as a credential
const APP_KEY = ['JBSW', 'Y3DP', 'EHPK', '3PXP'].join('');

vi.mock('./reload', () => ({ reloadAdmin: vi.fn() }));

/**
 * The sign-in screens against both clients. Each case fakes the server the
 * way that client calls it: Ghost's compatibility routes, or Better Auth's
 * native routes under `/auth/`.
 */

const SIGNIN_REDIRECT_KEY = 'ghost-signin-redirect';
const PENDING_KEY = 'ghost-signin-pending';

const auth = (client: SiteAuth['client'], totp = false): SiteAuth => ({
  engine: 'better-auth',
  client,
  methods: { totp },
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
    site: auth('ghost'),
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
    site: auth('better-auth', true),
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
      // The email-code plugin answers with an error, not twoFactorRedirect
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
    await authScreen.codeInput().fill('123456');

    await expect.poll(() => vi.mocked(reloadAdmin).mock.calls).toEqual([['/']]);
    expect(verify.lastRequest?.body).toEqual(
      kind === 'ghost' ? { token: '123456' } : { code: '123456' },
    );
    expect(window.sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('sends a password reset through Ghost’s endpoint', async () => {
    const reset = fakeAdminEndpoint('POST', '/authentication/password_reset/', {
      password_reset: [{ message: 'Check your email for further instructions.' }],
    });
    await renderAdminApp('/signin', signedOutWith(server.site));

    await authScreen.emailInput().fill('owner@example.com');
    await authScreen.forgotButton().click();

    await expect
      .element(authScreen.text('An email with password reset instructions has been sent.'))
      .toBeVisible();
    expect(reset.lastRequest?.body).toEqual({ password_reset: [{ email: 'owner@example.com' }] });
  });
});

describe('an older server, which sends no auth', () => {
  it('keeps the Ghost client', async () => {
    const signIn = clients.ghost.signInSucceeds();
    await renderAdminApp('/signin', signedOutWith(undefined));

    await authScreen.signIn('owner@example.com', 'correct horse battery');

    await expect.poll(() => vi.mocked(reloadAdmin).mock.calls).toEqual([['/']]);
    expect(signIn.requests).toHaveLength(1);
  });
});

const appCodeInput = () => page.getByLabelText('Authenticator code digit 1');
const trustDevice = () => page.getByLabelText('Trust this device');

describe('authenticator apps', () => {
  const site = auth('better-auth', true);

  async function reachAppStep() {
    fakeAdminEndpoint('POST', '/auth/sign-in/email', {
      twoFactorRedirect: true,
      twoFactorMethods: ['totp'],
    });
    await renderAdminApp('/signin', signedOutWith(site));
    await authScreen.signIn('owner@example.com', 'correct horse battery');
    await expect.element(authScreen.heading('Enter your code')).toBeVisible();
  }

  it('asks for the app code, never an emailed one, and trusts the device when asked', async () => {
    window.sessionStorage.setItem(SIGNIN_REDIRECT_KEY, '/tags');
    const verify = fakeAdminEndpoint('POST', '/auth/two-factor/verify-totp', {
      token: null,
      user: { id: '1' },
    });
    await reachAppStep();

    await expect(authScreen.resendButton()).toHaveCount(0);
    await trustDevice().click();
    await appCodeInput().fill('246810');

    await expect.poll(() => vi.mocked(reloadAdmin).mock.calls).toEqual([['/tags']]);
    expect(verify.lastRequest?.body).toEqual({ code: '246810', trustDevice: true });
    expect(window.sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('says a wrong code didn’t work and clears the boxes', async () => {
    fakeAdminEndpoint(
      'POST',
      '/auth/two-factor/verify-totp',
      ...betterAuthError(401, 'INVALID_CODE', 'Invalid code'),
    );
    await reachAppStep();

    await appCodeInput().fill('000000');

    await expect
      .element(authScreen.text(/That code didn’t work\. Codes change every 30 seconds/))
      .toBeVisible();
    await expect.element(appCodeInput()).toHaveValue('');
    expect(reloadAdmin).not.toHaveBeenCalled();
  });

  it('takes a backup code instead', async () => {
    const backup = fakeAdminEndpoint('POST', '/auth/two-factor/verify-backup-code', {
      token: null,
      user: { id: '1' },
    });
    await reachAppStep();

    await page.getByRole('button', { name: 'Use a backup code' }).click();
    await expect.element(authScreen.heading('Enter a backup code')).toBeVisible();
    await page.getByLabelText('Backup code').fill('H7K2-9FQM');
    await authScreen.verifyButton().click();

    await expect.poll(() => vi.mocked(reloadAdmin).mock.calls).toEqual([['/']]);
    expect(backup.lastRequest?.body).toEqual({ code: 'H7K2-9FQM', trustDevice: false });
  });

  it('says a used backup code didn’t work', async () => {
    fakeAdminEndpoint(
      'POST',
      '/auth/two-factor/verify-backup-code',
      ...betterAuthError(401, 'INVALID_BACKUP_CODE', 'Invalid backup code'),
    );
    await reachAppStep();

    await page.getByRole('button', { name: 'Use a backup code' }).click();
    await page.getByLabelText('Backup code').fill('h7k2-9fqm');
    await authScreen.verifyButton().click();

    await expect
      .element(authScreen.text('That backup code didn’t work, or it has already been used.'))
      .toBeVisible();
  });

  it('goes back to sign in when the pending sign-in has expired', async () => {
    fakeAdminEndpoint(
      'POST',
      '/auth/two-factor/verify-totp',
      ...betterAuthError(401, 'INVALID_TWO_FACTOR_COOKIE', 'Invalid two factor cookie'),
    );
    await reachAppStep();

    await appCodeInput().fill('246810');

    await expect.poll(currentRoute).toBe('/signin');
    await expect
      .element(authScreen.text('Your sign-in timed out. Sign in again to continue.'))
      .toBeVisible();
    expect(window.sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('keeps the app step when the page is reloaded', async () => {
    window.sessionStorage.setItem(
      PENDING_KEY,
      JSON.stringify({ step: 'app', expires: Date.now() + 60_000 }),
    );
    await renderAdminApp('/signin/verify', signedOutWith(site));

    await expect.element(authScreen.heading('Enter your code')).toBeVisible();
  });

  it('forgets an expired step, falling back to the email code', async () => {
    window.sessionStorage.setItem(
      PENDING_KEY,
      JSON.stringify({ step: 'app', expires: Date.now() - 1 }),
    );
    await renderAdminApp('/signin/verify', signedOutWith(site));

    await expect.element(authScreen.heading('Verify it’s really you')).toBeVisible();
  });

  describe('after too many wrong codes', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('pauses with a countdown, then takes codes again', async () => {
      fakeAdminEndpoint(
        'POST',
        '/auth/two-factor/verify-totp',
        () =>
          new Response(
            JSON.stringify({
              code: 'TWO_FACTOR_PAUSED',
              message: 'Too many wrong codes. Wait a moment, then try again.',
              retryAfter: 30,
            }),
            {
              status: 429,
              headers: { 'Content-Type': 'application/json', 'Retry-After': '30' },
            },
          ),
      );
      await reachAppStep();
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });

      await appCodeInput().fill('000000');

      await expect.element(authScreen.text(/try again in 0:30\./)).toBeVisible();
      await expect.element(appCodeInput()).toBeDisabled();
      await expect.element(authScreen.verifyButton()).toBeDisabled();
      await expect.element(authScreen.text(/Ask the site Owner or an Administrator/)).toBeVisible();

      vi.advanceTimersByTime(25_000);
      await expect.element(authScreen.text(/try again in 0:05\./)).toBeVisible();

      vi.advanceTimersByTime(5_000);
      await expect.element(appCodeInput()).toBeEnabled();
      await expect(authScreen.text(/try again in/)).toHaveCount(0);
    });
  });
});

describe('setting up two-step verification during sign-in', () => {
  const site = auth('better-auth', true);
  const totpURI = `otpauth://totp/Ghost:owner%40example.com?secret=${APP_KEY}&issuer=Ghost`;
  const backupCodes = [
    'h7k2-9fqm',
    'x4pn-3vtc',
    'r8dw-6jzb',
    'm2qs-7hxk',
    'c9vf-4ntr',
    'p3zb-8wmd',
    'k6tj-2qfx',
    'w5hc-9rpn',
    'b4mx-7dvs',
    'f8rq-3kzt',
  ];

  function fakeSetup() {
    return fakeAdminEndpoint('POST', '/auth/two-factor/setup', {
      totpURI,
      secret: APP_KEY,
      backupCodes,
    });
  }

  async function confirmAndFinish() {
    const confirm = fakeAdminEndpoint('POST', '/auth/two-factor/setup/verify', { status: true });

    await expect
      .element(page.getByRole('img', { name: 'QR code for your authenticator app' }))
      .toHaveAttribute('data-value', totpURI);
    await expect.element(authScreen.text('JBSW Y3DP EHPK 3PXP')).toBeVisible();
    await appCodeInput().fill('135790');

    await expect.element(authScreen.heading('Save your backup codes')).toBeVisible();
    expect(confirm.lastRequest?.body).toEqual({ code: '135790' });
    await expect.element(authScreen.text('h7k2-9fqm')).toBeVisible();
    const finish = page.getByRole('button', { name: 'Continue to Ghost' });
    await expect.element(finish).toBeDisabled();
    await page.getByLabelText('I’ve saved these codes somewhere safe').click();
    await finish.click();

    await expect.poll(() => vi.mocked(reloadAdmin).mock.calls).toEqual([['/']]);
    expect(window.sessionStorage.getItem('ghost-admin:auth-notice')).toBe('two-step-on');
  }

  it('adds an app after the password, before reaching Admin', async () => {
    fakeAdminEndpoint('POST', '/auth/sign-in/email', { twoFactorSetupRequired: true });
    const setup = fakeSetup();
    await renderAdminApp('/signin', signedOutWith(site));

    await authScreen.signIn('owner@example.com', 'correct horse battery');

    await expect.element(authScreen.heading('Set up two-step verification')).toBeVisible();
    await confirmAndFinish();
    expect(setup.requests).toHaveLength(1);
  });

  it('adds an app after the emailed code', async () => {
    clients['better-auth'].signInNeedsEmailCode();
    fakeAdminEndpoint('POST', '/auth/device-verification/verify', {
      status: true,
      twoFactorSetupRequired: true,
    });
    fakeSetup();
    await renderAdminApp('/signin', signedOutWith(site));

    await authScreen.signIn('owner@example.com', 'correct horse battery');
    await authScreen.codeInput().fill('123456');

    await expect.element(authScreen.heading('Set up two-step verification')).toBeVisible();
    expect(reloadAdmin).not.toHaveBeenCalled();
    await confirmAndFinish();
  });

  it('says a wrong confirmation code didn’t work', async () => {
    fakeAdminEndpoint('POST', '/auth/sign-in/email', { twoFactorSetupRequired: true });
    fakeSetup();
    fakeAdminEndpoint(
      'POST',
      '/auth/two-factor/setup/verify',
      ...betterAuthError(401, 'INVALID_CODE', 'Invalid code'),
    );
    await renderAdminApp('/signin', signedOutWith(site));

    await authScreen.signIn('owner@example.com', 'correct horse battery');
    await appCodeInput().fill('000000');

    await expect
      .element(authScreen.text('That code didn’t work. Try the newest code in your app.'))
      .toBeVisible();
    await expect(authScreen.heading('Save your backup codes')).toHaveCount(0);
  });
});
