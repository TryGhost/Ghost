import { beforeEach, describe, expect, it, vi } from 'vitest';
import { siteResponse } from '@tryghost/test-data';
import type { SiteAuth } from '@tryghost/admin-x-framework/api/site';
import {
  type RenderAdminAppOptions,
  fakeAdminEndpoint,
  fakeSetupStatus,
  plainText,
  renderAdminApp,
  signedOut,
} from '@test-utils/acceptance';
import { authScreen } from './auth.screen';
import { reloadAdmin } from './reload';

vi.mock('./reload', () => ({ reloadAdmin: vi.fn() }));

/**
 * The sign-in screens against both clients. Each case fakes the server the
 * way that client calls it: Ghost's compatibility routes, or Better Auth's
 * native routes under `/auth/`.
 */

const SIGNIN_REDIRECT_KEY = 'ghost-signin-redirect';

function siteWith(auth: SiteAuth | undefined) {
  const site = siteResponse();
  return { response: auth ? { site: { ...site.site, auth } } : site };
}

/** Signed out, on a server that sends `auth` (or none: an older server). */
function signedOutWith(auth: SiteAuth | undefined): RenderAdminAppOptions {
  return { boot: { ...signedOut().boot, browseSite: siteWith(auth) } };
}

const betterAuthError = (status: number, code: string, message: string) =>
  [{ code, message }, { status }] as const;

const textReply = { contentType: 'text/plain; charset=utf-8' };

type ServerFakes = {
  site: SiteAuth;
  signInSucceeds(): ReturnType<typeof fakeAdminEndpoint>;
  signInWrongPassword(): void;
  signInNeedsEmailCode(): void;
  verifyEmailCode(): ReturnType<typeof fakeAdminEndpoint>;
  resendEmailCode(): ReturnType<typeof fakeAdminEndpoint>;
  signOut(): ReturnType<typeof fakeAdminEndpoint>;
};

const clients: Record<'ghost' | 'better-auth', ServerFakes> = {
  ghost: {
    site: { engine: 'legacy', client: 'ghost' },
    signInSucceeds: () =>
      fakeAdminEndpoint('POST', '/session/', plainText('Created'), { status: 201, ...textReply }),
    signInWrongPassword: () => {
      fakeAdminEndpoint(
        'POST',
        '/session/',
        {
          errors: [
            {
              type: 'ValidationError',
              code: 'PASSWORD_INCORRECT',
              message: 'Your password is incorrect.',
              context: 'Your password is incorrect.',
            },
          ],
        },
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
    verifyEmailCode: () => fakeAdminEndpoint('PUT', '/session/verify/', plainText('OK'), textReply),
    resendEmailCode: () =>
      fakeAdminEndpoint('POST', '/session/verify/', plainText('OK'), textReply),
    signOut: () => fakeAdminEndpoint('DELETE', '/session/', null, { status: 204 }),
  },
  'better-auth': {
    site: { engine: 'better-auth', client: 'better-auth' },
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
    resendEmailCode: () =>
      fakeAdminEndpoint('POST', '/auth/device-verification/send', { status: true }),
    signOut: () => fakeAdminEndpoint('POST', '/auth/sign-out', { success: true }),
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
    expect(signIn.requests).toHaveLength(1);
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
    await expect.element(authScreen.passwordInput()).toHaveAttribute('aria-invalid', 'true');
    if (kind === 'better-auth') {
      // Better Auth doesn't say which field is wrong, so both are marked
      await expect.element(authScreen.text('Invalid email or password')).toBeVisible();
      await expect.element(authScreen.emailInput()).toHaveAttribute('aria-invalid', 'true');
    } else {
      await expect.element(authScreen.text('Your password is incorrect.')).toBeVisible();
      await expect.element(authScreen.emailInput()).not.toHaveAttribute('aria-invalid');
    }
    expect(reloadAdmin).not.toHaveBeenCalled();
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
  });

  it('resends the emailed code', async () => {
    server.signInNeedsEmailCode();
    const resend = server.resendEmailCode();
    await renderAdminApp('/signin', signedOutWith(server.site));

    await authScreen.signIn('owner@example.com', 'correct horse battery');
    await authScreen.resendButton().click();

    await expect.poll(() => resend.requests).toHaveLength(1);
  });

  it('sends a password reset through Ghost’s endpoint', async () => {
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

  it('signs out and reloads onto sign in', async () => {
    const signOut = server.signOut();
    await renderAdminApp('/signout', signedOutWith(server.site));

    await expect.poll(() => vi.mocked(reloadAdmin).mock.calls).toEqual([['/signin']]);
    expect(signOut.requests).toHaveLength(1);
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
