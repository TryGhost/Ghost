import { AboutPage, AdminPage } from '@/admin-pages';
import {
  type FakeUpdateCheckServer,
  storedNoticeIds,
  updateCheckNotices,
} from '@/helpers/services/update-check';
import { expect, test } from '@/helpers/playwright';
import type { APIRequestContext } from '@playwright/test';

const CRITICAL_ALERT = /Critical security update available/;
const DISMISSIBLE_ALERT = /Critical Ghost security update/;

/** Waits for Ghost's boot-time update check to get a notice from the fake and store it. */
async function waitForUpdateCheck(request: APIRequestContext, server: FakeUpdateCheckServer) {
  await expect
    .poll(() => server.served.length, { message: 'Ghost never got a notice from the fake' })
    .toBeGreaterThan(0);
  await expect
    .poll(() => storedNoticeIds(request), { message: 'Ghost never stored the notices it was sent' })
    .toEqual(expect.arrayContaining(server.servedMessageIds));
}

test.describe('Ghost Admin - update check notices', () => {
  test.use({ updateCheckEnabled: true });

  test.describe('a dismissible alert', () => {
    test.use({ updateCheckNotifications: [updateCheckNotices.dismissibleAlert()] });

    test('is shown until it is closed', async ({ page, updateCheckServer }) => {
      await waitForUpdateCheck(page.request, updateCheckServer!);
      const adminPage = new AdminPage(page);
      await adminPage.goto();

      await expect(adminPage.alert(DISMISSIBLE_ALERT)).toHaveAttribute('role', 'alert');
      await adminPage.closeAlertButton(DISMISSIBLE_ALERT).click();
      await expect(adminPage.alert(DISMISSIBLE_ALERT)).toBeHidden();

      // Closing marks the notice seen, so Ghost stops returning it.
      const [noticeId] = updateCheckServer!.servedMessageIds;
      await expect.poll(() => storedNoticeIds(page.request)).not.toContain(noticeId);
    });
  });

  test.describe('a critical alert that cannot be dismissed', () => {
    test.use({ updateCheckNotifications: [updateCheckNotices.criticalAlert()] });

    test('is shown as urgent, without a close button', async ({ page, updateCheckServer }) => {
      await waitForUpdateCheck(page.request, updateCheckServer!);
      const adminPage = new AdminPage(page);
      await adminPage.goto();

      await expect(adminPage.alert(CRITICAL_ALERT)).toHaveAttribute('role', 'alert');
      await expect(adminPage.closeAlertButton(CRITICAL_ALERT)).toHaveCount(0);

      // The server refuses to delete it, so it is back on the next page load.
      await adminPage.goto();
      await expect(adminPage.alert(CRITICAL_ALERT)).toBeVisible();
    });
  });

  test.describe('a notice for other Ghost versions', () => {
    // The service answers with the first notice for Ghost's version, so the excluded one comes first.
    test.use({
      updateCheckNotifications: [
        updateCheckNotices.criticalAlert('excludes-running-version'),
        updateCheckNotices.dismissibleAlert(),
      ],
    });

    test('is not shown', async ({ page, updateCheckServer }) => {
      await waitForUpdateCheck(page.request, updateCheckServer!);
      const adminPage = new AdminPage(page);
      await adminPage.goto();

      await expect(adminPage.alert(DISMISSIBLE_ALERT)).toBeVisible();
      await expect(adminPage.alert(CRITICAL_ALERT)).toHaveCount(0);
    });
  });

  test.describe('a release notice', () => {
    test.use({ updateCheckNotifications: [updateCheckNotices.release()] });

    test('is shown in Settings → About, not as an alert', async ({ page, updateCheckServer }) => {
      await waitForUpdateCheck(page.request, updateCheckServer!);
      const [release] = updateCheckServer!.served;
      const aboutPage = new AboutPage(page);
      await aboutPage.goto();

      await expect(aboutPage.releaseNotice).toContainText('Update available!');
      await expect(aboutPage.releaseNotice).toContainText(
        `Ghost ${release.version} has been released`,
      );
      // About shows it from the same notices Admin's alerts load, so they have loaded.
      await expect(new AdminPage(page).alerts).toHaveCount(0);
    });
  });
});
