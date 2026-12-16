import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';

import {
  fakeEditSettings,
  renderAdminApp,
  settingsResponse,
  type StaffUser,
} from '@test-utils/acceptance';
import { settingsScreen } from '@/settings/settings.screen';
import { fakeStaffWorld, user } from './staff.test-helpers';
import { siteWithTotp } from './__test-utils__/staff-two-step';

const securityGroup = () => page.getByTestId('security');

async function renderSettings({
  currentUser = user('Owner'),
  users,
  totp = true,
  settings = {},
}: {
  currentUser?: StaffUser;
  users?: StaffUser[];
  totp?: boolean | 'no methods' | null;
  settings?: Record<string, boolean>;
} = {}) {
  const { boot } = fakeStaffWorld({ currentUser, users });
  await renderAdminApp('/settings/staff', {
    boot: {
      ...boot,
      browseSite: { response: siteWithTotp(totp) },
      browseSettings: { response: settingsResponse({ settings }) },
    },
  });
}

describe('Settings > Security', () => {
  it.each(['Owner', 'Administrator'] as const)(
    'shows the Security group to %ss, above Staff, and moves the email switch into it',
    async (roleName) => {
      await renderSettings({ currentUser: user(roleName) });

      await expect.element(securityGroup().getByText('How staff sign in to Ghost.')).toBeVisible();
      await expect.element(settingsScreen.navItem('Security')).toBeVisible();
      await expect
        .element(securityGroup().getByRole('switch', { name: 'Email a code on every sign-in' }))
        .toBeVisible();
      await expect(
        settingsScreen.users().getByText('Security settings', { exact: true }),
      ).toHaveCount(0);

      const order = securityGroup()
        .element()
        .compareDocumentPosition(settingsScreen.users().element());
      expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    },
  );

  it('hides the Security group from Editors', async () => {
    await renderSettings({ currentUser: user('Editor') });

    await expect.element(settingsScreen.users()).toBeVisible();
    await expect(securityGroup()).toHaveCount(0);
  });

  it.each([
    ['an older server, which sends no auth', null],
    ['a server from before authenticator apps', 'no methods'],
    ['a server with authenticator apps off', false],
  ] as const)('keeps today’s Staff settings on %s', async (_, totp) => {
    await renderSettings({ totp });

    await expect
      .element(settingsScreen.users().getByText('Security settings', { exact: true }))
      .toBeVisible();
    await expect.element(settingsScreen.users().getByRole('switch')).toBeVisible();
    await expect(securityGroup()).toHaveCount(0);
    await expect(settingsScreen.navItem('Security')).toHaveCount(0);
  });

  it('confirms requiring two-step, listing staff who haven’t turned it on', async () => {
    const owner = user('Owner', { two_factor_enabled: true });
    const users = [
      owner,
      user('Administrator', { two_factor_enabled: false }),
      user('Editor', { two_factor_enabled: true }),
      user('Author', { two_factor_enabled: false }),
      user('Contributor', { two_factor_enabled: false, status: 'inactive' }),
    ];
    const settingsApi = fakeEditSettings();
    await renderSettings({ currentUser: owner, users, settings: { require_two_factor: false } });

    const requireSwitch = securityGroup().getByRole('switch', {
      name: 'Require two-step verification for all staff',
    });
    await expect.element(securityGroup().getByText('2 of 4 have it on.')).toBeVisible();
    await requireSwitch.click();

    const dialog = page.getByRole('alertdialog');
    await expect
      .element(dialog.getByText('2 staff members haven’t turned it on yet:'))
      .toBeVisible();
    await expect.element(dialog.getByText('administrator@test.com')).toBeVisible();
    await expect.element(dialog.getByText('author@test.com')).toBeVisible();
    await expect(dialog.getByText('contributor@test.com')).toHaveCount(0);
    await expect(dialog.getByText('editor@test.com')).toHaveCount(0);

    await dialog.getByRole('button', { name: 'Require two-step' }).click();

    await expect(settingsApi).toHaveEditedSettings([{ key: 'require_two_factor', value: true }]);
    await expect.element(requireSwitch).toBeChecked();
    // Everyone needs an app now, so the email switch has nothing to do
    await expect(
      securityGroup().getByRole('switch', { name: 'Email a code on every sign-in' }),
    ).toHaveCount(0);
  });

  it('makes no claim about staff it hasn’t loaded', async () => {
    const owner = user('Owner', { two_factor_enabled: true });
    // The first page of 100 all have it on; the last author, on page two, doesn't
    const authors = Array.from({ length: 100 }, (_, i) =>
      user('Author', {
        id: `author${i}`,
        slug: `author-${i}`,
        email: `author-${i}@test.com`,
        two_factor_enabled: i < 99,
      }),
    );
    await renderSettings({
      currentUser: owner,
      users: [owner, ...authors],
      settings: { require_two_factor: false },
    });

    const requireSwitch = securityGroup().getByRole('switch', {
      name: 'Require two-step verification for all staff',
    });
    await expect.element(requireSwitch).toBeVisible();
    await expect(securityGroup().getByText(/have it on/)).toHaveCount(0);
    await requireSwitch.click();

    const dialog = page.getByRole('alertdialog');
    await expect.element(dialog.getByText('Require two-step verification?')).toBeVisible();
    await expect(dialog.getByText('Everyone has already turned it on.')).toHaveCount(0);
  });

  it('leaves two-step optional when the confirmation is cancelled', async () => {
    const settingsApi = fakeEditSettings();
    await renderSettings({ settings: { require_two_factor: false } });

    await securityGroup()
      .getByRole('switch', { name: 'Require two-step verification for all staff' })
      .click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();

    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(settingsApi.requests).toHaveLength(0);
  });

  it('saves "Email a code on every sign-in" from its new place', async () => {
    const settingsApi = fakeEditSettings();
    await renderSettings({ settings: { require_email_mfa: false } });

    const toggle = securityGroup().getByRole('switch', { name: 'Email a code on every sign-in' });
    await expect
      .element(securityGroup().getByText(/For staff without an authenticator app/))
      .toBeVisible();
    await expect.element(toggle).not.toBeChecked();
    await toggle.click();

    await expect(settingsApi).toHaveEditedSettings([{ key: 'require_email_mfa', value: true }]);
    await expect.element(toggle).toBeChecked();
  });
});
