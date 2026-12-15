import { AppDetailsPage, AppPage, AppsPage } from '@/admin-pages';
import { FixtureApp } from '@/helpers/services/apps';
import { Page } from '@playwright/test';
import { expect, installApp, test } from '@/helpers/playwright';

/** Opens the installed app in a new tab of the same browser, as the same staff user. */
async function openInAnotherTab(page: Page, installationId: string): Promise<AppPage> {
  const otherTab = new AppPage(await page.context().newPage());
  await otherTab.gotoApp(installationId);
  return otherTab;
}

test.describe('Ghost Admin - An open app stops when it should', () => {
  // Apps get tokens from Better Auth's OAuth provider, which is registered only when the flag
  // is on at boot, so they run in the Better Auth project only.
  test.skip(
    process.env.GHOST_E2E_AUTH_ENGINE !== 'better-auth',
    'Apps need auth:engine better-auth',
  );
  test.use({ labs: { apps: true }, config: { labs__apps: 'true' } });

  test('a new description leaves the app open in another tab, still able to call Ghost', async ({
    page,
    fixtureApp,
  }) => {
    const appPage = new AppPage(page);
    const installationId = await installApp(page, fixtureApp.manifestUrl);
    // Typed into the app's page, so it's gone if the page loads again
    await appPage.app.adminApiPath.fill('/posts/?limit=1');

    fixtureApp.updateManifest({ description: 'A newer description.' });
    const otherTab = await openInAnotherTab(page, installationId);
    await expect(otherTab.frame).toBeVisible();
    await appPage.returnToTab();
    await appPage.app.callButton.click();

    await expect(appPage.app.result).toHaveText(/^200 /);
    await expect(appPage.app.adminApiPath).toHaveValue('/posts/?limit=1');
  });

  test('an uninstall in another tab closes the open app on its next call, saying why', async ({
    page,
    fixtureApp,
  }) => {
    const appPage = new AppPage(page);
    const installationId = await installApp(page, fixtureApp.manifestUrl);

    const otherTab = await page.context().newPage();
    const otherDetailsPage = new AppDetailsPage(otherTab);
    await otherDetailsPage.gotoDetails(installationId);
    await otherDetailsPage.uninstall();

    await appPage.app.callAdminApi('/posts/?limit=1');

    await expect(appPage.notInstalled).toBeVisible();
    await expect(appPage.frame).toHaveCount(0);
  });

  test('another app found at the manifest URL in another tab closes the open app on its next call', async ({
    page,
    fixtureApp,
  }) => {
    const appPage = new AppPage(page);
    const installationId = await installApp(page, fixtureApp.manifestUrl);

    fixtureApp.updateManifest({ id: `${fixtureApp.manifest.id}-another` });
    const otherTab = await openInAnotherTab(page, installationId);
    await expect(otherTab.unavailable).toBeVisible();

    await appPage.app.callAdminApi('/posts/?limit=1');

    await expect(appPage.unavailable).toBeVisible();
    await expect(appPage.frame).toHaveCount(0);
  });

  test('a suspension found in another tab closes the open app on its next call and shows the review', async ({
    page,
    fixtureApp,
  }) => {
    const appPage = new AppPage(page);
    const installationId = await installApp(page, fixtureApp.manifestUrl);

    fixtureApp.setPageUrl('app-v2.html');
    const otherTab = await openInAnotherTab(page, installationId);
    await expect(otherTab.needsApproval).toBeVisible();

    await appPage.app.callAdminApi('/posts/?limit=1');

    await expect(appPage.needsApproval).toBeVisible();
    await expect(appPage.frame).toHaveCount(0);
  });

  test('a move approved in another tab closes the open app on its next call and reopens it at the new URL', async ({
    page,
    fixtureApp,
  }) => {
    const appPage = new AppPage(page);
    await installApp(page, fixtureApp.manifestUrl);
    const movedApp = new FixtureApp({
      appId: fixtureApp.manifest.id,
      identityKey: fixtureApp.identityKey,
    });
    await movedApp.start();

    try {
      const otherTab = new AppsPage(await page.context().newPage());
      await otherTab.gotoInstallLink(movedApp.manifestUrl);
      await otherTab.installDialog.approveChanges();

      await appPage.app.callAdminApi('/posts/?limit=1');

      await expect(appPage.frame).toHaveAttribute('src', `${movedApp.origin}/app.html`);
      await expect(appPage.app.servedFrom).toHaveText('/app.html');
    } finally {
      await movedApp.stop();
    }
  });
});
