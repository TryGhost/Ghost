import { AnalyticsOverviewPage, LoginPage, PasswordResetPage, SettingsPage } from '@/admin-pages';
import { EmailClient, MailPit } from '@/helpers/services/email/mail-pit';
import { expect, test } from '@/helpers/playwright';
import { extractPasswordResetLink } from '@/helpers/services/email/utils';
import { usePerTestIsolation } from '@/helpers/playwright/isolation';
import type { Page } from '@playwright/test';

usePerTestIsolation();

test.describe('Ghost Admin - Reset Password', () => {
  const emailClient: EmailClient = new MailPit();

  async function logout(page: Page) {
    const loginPage = new LoginPage(page);
    await loginPage.logout();
  }

  test('resets account owner password', async ({ page, ghostAccountOwner }) => {
    await logout(page);
    const { email } = ghostAccountOwner;
    const newPassword = 'test@lginSecure@123';

    const loginPage = new LoginPage(page);
    await loginPage.requestPasswordReset(ghostAccountOwner.email);
    await expect
      .soft(loginPage.body)
      .toContainText(
        "If that email address belongs to a staff user, we've sent password reset instructions.",
      );

    const messages = await emailClient.search({ subject: 'Reset Password', to: email });
    const latestMessage = await emailClient.getMessageDetailed(messages[0]);
    const passwordResetUrl = extractPasswordResetLink(latestMessage);
    await loginPage.goto(passwordResetUrl);

    const passwordResetPage = new PasswordResetPage(page);
    await passwordResetPage.resetPassword(newPassword, newPassword);

    const analyticsPage = new AnalyticsOverviewPage(page);
    await expect(analyticsPage.header).toBeVisible();
    await expect(page.getByText('Password updated')).toBeVisible();

    const cookies = await page.context().cookies();
    expect(cookies.find(({ name }) => name === 'ghost-admin-api-session')).toBeDefined();
  });

  test('resets account owner password when 2FA enabled', async ({ page, ghostAccountOwner }) => {
    const newPassword = 'test@lginSecure@123';

    const settingsPage = new SettingsPage(page);
    await settingsPage.staffSection.goto();
    await settingsPage.staffSection.enableRequireTwoFa();
    await logout(page);

    const loginPage = new LoginPage(page);
    await loginPage.requestPasswordReset(ghostAccountOwner.email);
    await expect
      .soft(loginPage.body)
      .toContainText(
        "If that email address belongs to a staff user, we've sent password reset instructions.",
      );

    const messages = await emailClient.search({
      subject: 'Reset Password',
      to: ghostAccountOwner.email,
    });
    const latestMessage = await emailClient.getMessageDetailed(messages[0]);
    const passwordResetUrl = extractPasswordResetLink(latestMessage);
    await loginPage.goto(passwordResetUrl);

    const passwordResetPage = new PasswordResetPage(page);
    await passwordResetPage.resetPassword(newPassword, newPassword);

    // The emailed link already proves the address, so the reset signs in a
    // verified session and no code is asked for
    const analyticsPage = new AnalyticsOverviewPage(page);
    await expect(analyticsPage.header).toBeVisible();
    await expect(page.getByText('Password updated')).toBeVisible();
  });
});
