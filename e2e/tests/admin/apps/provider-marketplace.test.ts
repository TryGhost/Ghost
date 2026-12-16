import { AppPage, AppsPage } from '@/admin-pages';
import { expect, test } from '@/helpers/playwright';

test.describe('Ghost Admin - provider Marketplace', () => {
  test.skip(process.env.GHOST_E2E_AUTH_ENGINE !== 'better-auth', 'Apps need Better Auth');

  test.use({
    labs: { apps: true },
    config: async ({ fixtureApp }, use) => {
      fixtureApp.updateManifest({
        name: 'Marketplace',
        scopes: ['app:browse', 'app:request_install'],
      });
      await use({
        labs__apps: 'true',
        apps__providerApps__marketplace__manifestUrl: fixtureApp.manifestUrl,
        apps__providerApps__marketplace__appId: fixtureApp.manifest.id,
        apps__providerApps__marketplace__publicKey: fixtureApp.identityKey.x,
      });
    },
  });

  test('provisions Marketplace before Browse and reuses it without a publisher install', async ({
    page,
  }) => {
    const apps = new AppsPage(page);
    const marketplace = new AppPage(page);
    // Background provisioning can still be fetching the signed manifest at login.
    await expect
      .poll(async () => {
        const response = await page.request.get('/ghost/api/admin/apps/installations/');
        return (await response.json()).app_installations.length;
      })
      .toBe(1);
    await apps.goto();
    await expect(apps.browseLink).toBeVisible();
    await expect(apps.rows).toHaveCount(0);
    await apps.browseLink.click();
    await expect(marketplace.app.servedFrom).toHaveText('/app.html');
    const id = marketplace.installationId();

    await apps.goto();
    await expect(apps.browseLink).toBeVisible();
    await expect(apps.rows).toHaveCount(0);
    await apps.browseLink.click();
    await expect(marketplace.app.servedFrom).toHaveText('/app.html');
    expect(marketplace.installationId()).toBe(id);
  });
});
