import { beforeEach, expect, it, vi } from 'vitest';
import { siteResponse } from '@tryghost/test-data';
import {
  allowUnhandledRequests,
  authToken,
  currentRoute,
  fakeAdminEndpoint,
  renderAdminApp,
} from '@test-utils/acceptance';
import { page } from 'vitest/browser';
import { authScreen } from './auth.screen';
import { reloadAdmin } from './reload';

// Signed-in boots live apart from the signed-out specs: once this page load
// has seen the session work, a later 403 would take the test page away.

vi.mock('./reload', () => ({ reloadAdmin: vi.fn() }));

beforeEach(() => {
  vi.mocked(reloadAdmin).mockClear();
  window.sessionStorage.clear();
});

it('sends a signed-in user away from sign in', async () => {
  // The analytics dashboard it lands on owns its request graph.
  allowUnhandledRequests();
  await renderAdminApp('/signin');

  await expect.poll(currentRoute).toBe('/analytics');
});

it.each([
  [
    'reset',
    `/reset/${authToken('owner@example.com')}`,
    'You can’t reset your password while you’re signed in.',
  ],
  [
    'signup',
    `/signup/${authToken('staff@example.com')}`,
    'You need to sign out to register as a new user.',
  ],
])('warns a signed-in user off %s', async (_screen, route, warning) => {
  // The analytics dashboard it lands on owns its request graph.
  allowUnhandledRequests();
  await renderAdminApp(route);

  await expect.element(authScreen.text(warning)).toBeVisible();
  await expect.poll(currentRoute).toBe('/analytics');
});

it('signs out and reloads onto sign in', async () => {
  const sessionApi = fakeAdminEndpoint('DELETE', '/session/', null, { status: 204 });
  await renderAdminApp('/signout');

  await expect.poll(() => vi.mocked(reloadAdmin).mock.calls).toEqual([['/signin']]);
  expect(sessionApi.requests).toHaveLength(1);
});

it('confirms a password reset once the admin has reloaded', async () => {
  window.sessionStorage.setItem('ghost-admin:auth-notice', 'password-updated');
  await renderAdminApp('/tags');
  fakeAdminEndpoint('GET', /^\/tags\//, { tags: [], meta: { pagination: { next: null } } });

  await expect.element(authScreen.text('Password updated')).toBeVisible();
  expect(window.sessionStorage.getItem('ghost-admin:auth-notice')).toBeNull();
});

const totpSite = () => {
  const { site } = siteResponse();
  return {
    response: {
      site: {
        ...site,
        auth: { engine: 'better-auth', client: 'better-auth', methods: { totp: true } },
      },
    },
  };
};

it.each([
  [2, true],
  [4, false],
])('after signing in with %i backup codes left, warns: %s', async (remaining, warns) => {
  window.sessionStorage.setItem('ghost-admin:check-backup-codes', '1');
  const status = fakeAdminEndpoint('GET', '/auth/two-factor/status', {
    enabled: true,
    backupCodesRemaining: remaining,
    required: false,
    setupRequired: false,
  });
  fakeAdminEndpoint('GET', /^\/tags\//, { tags: [], meta: { pagination: { next: null } } });
  await renderAdminApp('/tags', { boot: { browseSite: totpSite() } });

  await expect.poll(() => status.requests).toHaveLength(1);
  if (warns) {
    await expect.element(authScreen.text(`You have ${remaining} backup codes left`)).toBeVisible();
  } else {
    await expect.element(page.getByRole('heading', { name: 'Tags' })).toBeVisible();
    await expect(authScreen.text(/backup codes? left/)).toHaveCount(0);
  }
  // Cleared by an effect once the current user loads, which can trail the status request
  await expect
    .poll(() => window.sessionStorage.getItem('ghost-admin:check-backup-codes'))
    .toBeNull();
});

it('points to new backup codes after a reload skipped saving them', async () => {
  // Setup during sign-in was confirmed, which signed the session in, then the tab
  // reloaded and booted signed in
  window.sessionStorage.setItem('ghost-admin:unsaved-backup-codes', '1');
  // The profile it opens owns its request graph.
  allowUnhandledRequests();
  fakeAdminEndpoint('GET', /^\/tags\//, { tags: [], meta: { pagination: { next: null } } });
  await renderAdminApp('/tags', { boot: { browseSite: totpSite() } });

  await expect.element(authScreen.text('Your backup codes weren’t saved')).toBeVisible();
  await page.getByRole('button', { name: 'Get new codes' }).click();

  await expect.poll(currentRoute).toMatch(/^\/settings\/staff\/[^/]+\/security$/);
  expect(window.sessionStorage.getItem('ghost-admin:unsaved-backup-codes')).toBeNull();
});

it('doesn’t check backup codes where authenticator apps are off', async () => {
  window.sessionStorage.setItem('ghost-admin:check-backup-codes', '1');
  const status = fakeAdminEndpoint('GET', '/auth/two-factor/status', {
    enabled: true,
    backupCodesRemaining: 1,
    required: false,
    setupRequired: false,
  });
  fakeAdminEndpoint('GET', /^\/tags\//, { tags: [], meta: { pagination: { next: null } } });
  await renderAdminApp('/tags');

  await expect.element(page.getByRole('heading', { name: 'Tags' })).toBeVisible();
  expect(status.requests).toHaveLength(0);
});
