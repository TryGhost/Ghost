import { AppDetailsPage, AppPage, AppsPage, LoginPage, SidebarPage } from '@/admin-pages';
import { FixtureApp } from '@/helpers/services/apps';
import { Request } from '@playwright/test';
import { expect, installApp, test, withIsolatedPage } from '@/helpers/playwright';

/** The app's call that's still running when its session ends, told apart from Admin's own requests. */
const HELD_CALL_FILTER = 'slug:e2e-held-call';
const HELD_CALL_PATH = `/posts/?filter=${HELD_CALL_FILTER}`;
const isHeldCall = (request: Request | URL) => {
  const url = request instanceof URL ? request : new URL(request.url());
  return (
    url.pathname === '/ghost/api/admin/posts/' &&
    url.searchParams.get('filter') === HELD_CALL_FILTER
  );
};

test.describe('Ghost Admin - App install lifecycle', () => {
  // Apps get tokens from Better Auth's OAuth provider, which is registered only when the flag
  // is on at boot, so they run in the Better Auth project only.
  test.skip(
    process.env.GHOST_E2E_AUTH_ENGINE !== 'better-auth',
    'Apps need auth:engine better-auth',
  );
  test.use({ labs: { apps: true }, config: { labs__apps: 'true' } });

  test('installs an app that opens and calls the Admin API', async ({ page, fixtureApp }) => {
    const appsPage = new AppsPage(page);
    const appPage = new AppPage(page);

    await appsPage.gotoInstallLink(fixtureApp.manifestUrl);
    await expect(appsPage.installDialog.modal).toContainText(fixtureApp.manifest.name);
    await appsPage.installDialog.install();

    await expect(appPage.frame).toBeVisible();
    await expect(appPage.app.servedFrom).toHaveText('/app.html');
    await appPage.app.callAdminApi('/posts/');
    await expect(appPage.app.result).toHaveText(/^200 \{"posts":/);
  });

  test('another administrator opens the site’s installation without approving it again', async ({
    page,
    browser,
    baseURL,
    fixtureApp,
    ghostAccountAdministrator,
  }) => {
    const installationId = await installApp(page, fixtureApp.manifestUrl);

    await withIsolatedPage(browser, { baseURL }, async ({ page: otherPage }) => {
      const login = new LoginPage(otherPage);
      await login.goto();
      await login.signIn(ghostAccountAdministrator.email, ghostAccountAdministrator.password);
      await expect(new SidebarPage(otherPage).sidebar).toBeVisible();

      const otherApp = new AppPage(otherPage);
      await otherApp.gotoApp(installationId);
      await expect(otherApp.frame).toBeVisible();
      await expect(otherApp.installDialog.modal).toHaveCount(0);
      await otherApp.app.callAdminApi('/posts/');
      await expect(otherApp.app.result).toHaveText(/^200 \{"posts":/);
    });
  });

  test('Ghost refuses an app’s requests to endpoints no app may call', async ({
    page,
    fixtureApp,
  }) => {
    const appPage = new AppPage(page);
    await installApp(page, fixtureApp.manifestUrl);
    const refusals: Array<[path: string, status: number]> = [];
    page.on('response', (response) =>
      refusals.push([new URL(response.url()).pathname, response.status()]),
    );

    // Admin sends them with the app's token, and the app gets Ghost's refusal.
    for (const path of ['/db/', '/users/me/token/']) {
      await appPage.app.callAdminApi(path);
      await expect(appPage.app.result).toHaveText(/^403 \{"errors":\[\{"message":/);
      await expect(appPage.app.result).toContainText('"code":"APP_NOT_ALLOWED"');
    }
    expect(refusals).toContainEqual(['/ghost/api/admin/db/', 403]);
    expect(refusals).toContainEqual(['/ghost/api/admin/users/me/token/', 403]);

    // Admin refuses a request a server-gap check refuses, without sending it.
    await appPage.app.callAdminApi('/posts/?include=authors.roles');
    await expect(appPage.app.result).toHaveText(
      "blocked: Apps can't include authors.roles on GET /posts/",
    );
  });

  test('an uninstall from another Admin session ends the open app’s session, and reinstalling starts a new installation', async ({
    page,
    browser,
    baseURL,
    fixtureApp,
    ghostAccountAdministrator,
  }) => {
    const appPage = new AppPage(page);
    const detailsPage = new AppDetailsPage(page);
    const installationId = await installApp(page, fixtureApp.manifestUrl);

    // The app's call is still running when the session ends: its request is held, never answered.
    await page.route(isHeldCall, () => {});
    const held = page.waitForRequest(isHeldCall);
    const aborted = page.waitForEvent('requestfailed', isHeldCall);
    await appPage.app.callAdminApi(HELD_CALL_PATH);
    await held;

    await withIsolatedPage(browser, { baseURL }, async ({ page: otherPage }) => {
      const loginPage = new LoginPage(otherPage);
      await loginPage.goto();
      await loginPage.signIn(ghostAccountAdministrator.email, ghostAccountAdministrator.password);
      await expect(new SidebarPage(otherPage).sidebar).toBeVisible();

      const otherDetailsPage = new AppDetailsPage(otherPage);
      await otherDetailsPage.gotoDetails(installationId);
      await otherDetailsPage.uninstall();
    });

    // Admin sees the change when the publisher comes back to the tab, and ends the session: the
    // app's running call is cancelled and its frame removed.
    await appPage.returnToTab();
    await aborted;
    await expect(appPage.notInstalled).toBeVisible();
    await expect(appPage.frame).toHaveCount(0);
    await page.unrouteAll({ behavior: 'ignoreErrors' });

    const reinstalledId = await installApp(page, fixtureApp.manifestUrl);
    expect(reinstalledId).not.toBe(installationId);

    await appPage.gotoApp(installationId);
    await expect(appPage.notInstalled).toBeVisible();
    await detailsPage.gotoDetails(installationId);
    await expect(detailsPage.details).toContainText('Uninstalled');
    await detailsPage.gotoDetails(reinstalledId);
    await expect(detailsPage.historyEntries).toHaveCount(1);
    await expect(detailsPage.historyEntries).toContainText('Installed');
  });

  test('installs the app as it is now when it changed during the review', async ({
    page,
    fixtureApp,
  }) => {
    const appsPage = new AppsPage(page);
    const appPage = new AppPage(page);
    const { installDialog } = appsPage;

    await appsPage.gotoInstallLink(fixtureApp.manifestUrl);
    await expect(installDialog.installButton).toBeVisible();
    fixtureApp.updateManifest({ description: 'Changed during the review.' });

    const confirmed = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/ghost/api/admin/apps/installations/',
    );
    await installDialog.installButton.click();
    expect((await confirmed).status()).toBe(409);
    await expect(installDialog.notice).toBeVisible();
    await expect(installDialog.modal).toContainText('Changed during the review.');

    await installDialog.install();
    await expect(appPage.frame).toBeVisible();
  });

  test('moving an app through its install link updates the existing installation', async ({
    page,
    fixtureApp,
  }) => {
    const appsPage = new AppsPage(page);
    const appPage = new AppPage(page);
    const detailsPage = new AppDetailsPage(page);
    const installationId = await installApp(page, fixtureApp.manifestUrl);
    // The same app, now served from another host.
    const movedApp = new FixtureApp({
      appId: fixtureApp.manifest.id,
      identityKey: fixtureApp.identityKey,
    });
    await movedApp.start();

    try {
      await appsPage.gotoInstallLink(movedApp.manifestUrl);
      await expect(
        appsPage.installDialog.changes.filter({ hasText: 'Install link' }),
      ).toContainText(movedApp.manifestUrl);
      await appsPage.installDialog.approveChanges();

      await appPage.gotoApp(installationId);
      await expect(appPage.frame).toBeVisible();
      await expect(appPage.frame).toHaveAttribute('src', `${movedApp.origin}/app.html`);
      await detailsPage.gotoDetails(installationId);
      await expect(detailsPage.historyEntries.first()).toContainText(
        `Moved to ${new URL(movedApp.origin).host}`,
      );
    } finally {
      await movedApp.stop();
    }
  });
});
