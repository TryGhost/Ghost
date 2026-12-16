import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';

import {
  currentRoute,
  fakeAdminEndpoint,
  renderAdminApp,
  type StaffUser,
} from '@test-utils/acceptance';
import { settingsScreen } from '@/settings/settings.screen';
import { fakeStaffWorld, user } from './staff.test-helpers';
import {
  BACKUP_CODE,
  RIGHT_CODE,
  backupCodes,
  betterAuthError,
  fakeCodeEndpoint,
  fakeTwoFactorStatus,
  siteWithTotp,
} from './__test-utils__/staff-two-step';

// A made-up base32 key, split so it doesn't read as a credential
const APP_KEY = ['JBSW', 'Y3DP', 'EHPK', '3PXP'].join('');

const modal = () => page.getByTestId('user-detail-modal');
const dialog = () => page.getByRole('alertdialog');
const securityTab = () => modal().getByRole('tab', { name: 'Security' });
const twoStepBox = () => modal().getByTestId('two-step-box');
const firstDigit = () => dialog().getByLabelText('Verification code digit 1');

async function openProfile({
  currentUser = user('Owner'),
  target = currentUser,
  users = [currentUser],
  totp = true,
}: {
  currentUser?: StaffUser;
  target?: StaffUser;
  users?: StaffUser[];
  totp?: boolean | null;
} = {}) {
  const { boot } = fakeStaffWorld({ currentUser, users });
  for (const staffUser of users) {
    fakeAdminEndpoint('GET', `/users/slug/${staffUser.slug}/?include=roles%2Ctwo_factor`, {
      users: [staffUser],
    });
  }
  await renderAdminApp(`/settings/staff/${target.slug}/security`, {
    boot: { ...boot, browseSite: { response: siteWithTotp(totp) } },
  });
}

describe('Profile > Security: your own two-step', () => {
  it('sets up an authenticator app: scan, a wrong code, the right code, then backup codes', async () => {
    fakeTwoFactorStatus();
    const codes = backupCodes();
    fakeAdminEndpoint('POST', '/auth/two-factor/setup', {
      totpURI: `otpauth://totp/Ghost:owner%40test.com?secret=${APP_KEY}&issuer=Ghost`,
      secret: APP_KEY,
      backupCodes: codes,
    });
    const verifyApi = fakeCodeEndpoint('/auth/two-factor/setup/verify', { status: true });
    await openProfile();

    await expect.element(securityTab()).toHaveAttribute('aria-selected', 'true');
    await expect.element(twoStepBox().getByText('Off', { exact: true })).toBeVisible();
    await twoStepBox().getByRole('button', { name: 'Turn on' }).click();

    // Step 1: a real QR code and the key to type in
    await expect.element(dialog().getByText('Scan the QR code')).toBeVisible();
    await expect
      .element(dialog().getByRole('img', { name: 'QR code for your authenticator app' }))
      .toBeVisible();
    await expect.element(dialog().getByText('JBSW Y3DP EHPK 3PXP')).toBeVisible();
    await dialog().getByRole('button', { name: 'Next' }).click();

    // Step 2: a wrong code shows the banner
    await firstDigit().fill('000000');
    await expect
      .element(dialog().getByRole('alert'))
      .toMatchTextContent('That code didn’t work. Try the newest code in your app.');
    await firstDigit().fill(RIGHT_CODE);
    await expect.poll(() => verifyApi.lastRequest?.body).toEqual({ code: RIGHT_CODE });

    // Step 3: the codes, and Finish waits for the checkbox
    await expect.element(dialog().getByText('Save your backup codes')).toBeVisible();
    await expect.element(dialog().getByText(codes[0])).toBeVisible();
    await expect.element(dialog().getByText(codes[9])).toBeVisible();
    const finish = dialog().getByRole('button', { name: 'Finish' });
    await expect.element(finish).toBeDisabled();
    await dialog().getByLabelText('I’ve saved these codes somewhere safe').click();
    await finish.click();

    await expect(dialog()).toHaveCount(0);
    await expect
      .element(settingsScreen.successToast())
      .toMatchTextContent('We’ve emailed owner@test.com');
  });

  it('gets new backup codes after a code, showing wrong and paused codes', async () => {
    fakeTwoFactorStatus({ enabled: true, backupCodesRemaining: 2 });
    const newCodes = backupCodes('n');
    let attempts = 0;
    fakeAdminEndpoint('POST', '/auth/two-factor/backup-codes', ({ body }) => {
      attempts += 1;
      if (attempts === 2) {
        return betterAuthError(429, 'TWO_FACTOR_PAUSED', { retryAfter: 30 });
      }
      return (body as { code: string }).code === RIGHT_CODE
        ? { backupCodes: newCodes }
        : betterAuthError(401, 'INVALID_CODE');
    });
    await openProfile();

    await expect
      .element(twoStepBox().getByTestId('backup-codes-left'))
      .toHaveTextContent('2 of 10 backup codes left.');
    await expect
      .element(twoStepBox().getByTestId('backup-codes-left'))
      .toHaveClass('text-state-warning');
    await twoStepBox().getByRole('button', { name: 'Get new codes' }).click();

    await firstDigit().fill('000000');
    await expect
      .element(dialog().getByRole('alert'))
      .toHaveTextContent('That code didn’t work. Try the newest code in your app.');
    await firstDigit().fill('111111');
    await expect
      .element(dialog().getByRole('alert'))
      .toHaveTextContent('Too many wrong codes. Try again in 30 seconds.');
    await firstDigit().fill(RIGHT_CODE);

    await expect.element(dialog().getByText('Your new backup codes')).toBeVisible();
    await expect.element(dialog().getByText(newCodes[0])).toBeVisible();
    await dialog().getByLabelText('I’ve saved these codes somewhere safe').click();
    await dialog().getByRole('button', { name: 'Done' }).click();

    await expect(dialog()).toHaveCount(0);
    await expect
      .element(settingsScreen.successToast())
      .toMatchTextContent('New backup codes saved');
  });

  it('turns two-step off with a backup code', async () => {
    fakeTwoFactorStatus({ enabled: true, backupCodesRemaining: 8 });
    const disableApi = fakeCodeEndpoint('/auth/two-factor/disable', { status: true });
    await openProfile();

    await expect
      .element(twoStepBox().getByTestId('backup-codes-left'))
      .not.toHaveClass('text-state-warning');
    await twoStepBox().getByRole('button', { name: 'Turn off' }).click();
    await dialog().getByRole('button', { name: 'Lost your device? Use a backup code' }).click();
    await dialog().getByLabelText('Backup code').fill('nope-nope');
    await dialog().getByRole('button', { name: 'Turn off' }).click();
    await expect
      .element(dialog().getByRole('alert'))
      .toHaveTextContent('That backup code didn’t work, or it has already been used.');

    await dialog().getByLabelText('Backup code').fill(BACKUP_CODE);
    await dialog().getByRole('button', { name: 'Turn off' }).click();

    await expect.poll(() => disableApi.lastRequest?.body).toEqual({ code: BACKUP_CODE });
    await expect(dialog()).toHaveCount(0);
    await expect
      .element(settingsScreen.successToast())
      .toMatchTextContent('Two-step verification is off');
  });

  it('marks two-step Required and hides Turn off when the site requires it', async () => {
    fakeTwoFactorStatus({ enabled: true, backupCodesRemaining: 10, required: true });
    await openProfile();

    await expect.element(twoStepBox().getByText('Required', { exact: true })).toBeVisible();
    await expect.element(twoStepBox().getByRole('button', { name: 'Get new codes' })).toBeVisible();
    await expect(twoStepBox().getByRole('button', { name: 'Turn off' })).toHaveCount(0);
  });

  it('has no Security tab on an older server', async () => {
    await openProfile({ totp: null });

    await expect.element(modal().getByRole('tab', { name: 'Profile' })).toBeVisible();
    await expect(securityTab()).toHaveCount(0);
  });
});

describe('Profile > Security: someone else’s two-step', () => {
  it('lets an Administrator reset another person’s two-step', async () => {
    const admin = user('Administrator');
    const editor = user('Editor', { two_factor_enabled: true });
    const resetApi = fakeAdminEndpoint(
      'DELETE',
      `/users/${editor.id}/two_factor/`,
      () => new Response(null, { status: 204 }),
    );
    await openProfile({
      currentUser: admin,
      target: editor,
      users: [user('Owner'), admin, editor],
    });

    await expect.element(twoStepBox().getByText('On', { exact: true })).toBeVisible();
    await twoStepBox().getByRole('button', { name: 'Reset two-step verification' }).click();
    await expect.element(dialog().getByText('Reset Editor’s two-step verification?')).toBeVisible();
    await dialog().getByRole('button', { name: 'Reset' }).click();

    await expect.poll(() => resetApi.requests.length).toBe(1);
    await expect
      .element(settingsScreen.successToast())
      .toMatchTextContent('Two-step verification reset');
  });

  it('has nothing to reset when the person hasn’t turned two-step on', async () => {
    const owner = user('Owner');
    const author = user('Author', { two_factor_enabled: false });
    await openProfile({ currentUser: owner, target: author, users: [owner, author] });

    await expect.element(twoStepBox()).toMatchTextContent('nothing to reset');
    await expect(
      twoStepBox().getByRole('button', { name: 'Reset two-step verification' }),
    ).toHaveCount(0);
  });

  it('gives an Administrator no Security tab on the Owner’s profile', async () => {
    const admin = user('Administrator');
    const owner = user('Owner', { two_factor_enabled: true });
    await openProfile({ currentUser: admin, target: owner, users: [owner, admin] });

    await expect.element(modal().getByRole('tab', { name: 'Profile' })).toBeVisible();
    await expect(securityTab()).toHaveCount(0);
  });

  it.each(['Author', 'Contributor'] as const)(
    'lets %ss open their own Security tab',
    async (roleName) => {
      fakeTwoFactorStatus();
      const self = user(roleName);
      await openProfile({ currentUser: self, users: [self] });

      await expect.element(securityTab()).toHaveAttribute('aria-selected', 'true');
      await expect.element(twoStepBox().getByRole('button', { name: 'Turn on' })).toBeVisible();
      expect(currentRoute()).toBe(`/settings/staff/${self.slug}/security`);
    },
  );

  it('shows your own two-step, not the reset card, on your own profile', async () => {
    fakeTwoFactorStatus({ enabled: true, backupCodesRemaining: 10 });
    const owner = user('Owner');
    await openProfile({ currentUser: owner, users: [owner, user('Administrator')] });

    await expect.element(twoStepBox().getByRole('button', { name: 'Get new codes' })).toBeVisible();
    await expect(modal().getByRole('button', { name: 'Reset two-step verification' })).toHaveCount(
      0,
    );
  });
});
