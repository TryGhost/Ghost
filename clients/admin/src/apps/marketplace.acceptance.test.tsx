import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import type { AppInstallationPreview } from '@tryghost/admin-x-framework/api/app-installations';
import {
  callAppFrame,
  currentRoute,
  fakeAdminEndpoint,
  renderAdminApp,
} from '@test-utils/acceptance';
import { appsScreen } from './apps.screen';
import { authorizeRoute } from './lib/routes';
import {
  APP_ORIGIN,
  MANIFEST_URL,
  fakeInstallations,
  fakeMarketplace,
  fakePreview,
  fakeSessionStart,
  installation,
  labs,
  manifest,
  marketplaceInstallation,
  preview,
  previewResponse,
  withMarketplace,
} from './apps.test-utils';

const MARKETPLACE = marketplaceInstallation();

const LISTING_ROUTE = '/apps/browse/com.example.podcast';
const AUTHORIZE_ROUTE = authorizeRoute(MANIFEST_URL, LISTING_ROUTE);
const APP_ROUTE = `/apps/${installation().id}`;

const marketplaceSite = { labs, boot: withMarketplace() };

/** Asks Admin to install the app at `MANIFEST_URL`, as the marketplace's Install does. */
const askToInstall = () =>
  // Admin leaves Browse, so the call may never be answered.
  void callAppFrame(APP_ORIGIN, 'open', { install: { manifest_url: MANIFEST_URL } }).catch(
    () => {},
  );

describe('The marketplace at Browse', () => {
  it('shows the marketplace, which is part of Admin, so has no app footer', async () => {
    fakeInstallations();
    await fakeMarketplace(MARKETPLACE);

    await renderAdminApp('/apps/browse', marketplaceSite);

    await expect.element(appsScreen.frame()).toBeVisible();
    await expect.element(appsScreen.footer()).not.toBeInTheDocument();
  });

  it('opens Admin’s approval page in its place when the marketplace asks to install', async () => {
    fakeInstallations();
    await fakeMarketplace(MARKETPLACE);
    fakePreview(previewResponse(preview()));
    await renderAdminApp(LISTING_ROUTE, marketplaceSite);
    await expect.element(appsScreen.frame()).toBeVisible();

    askToInstall();

    await expect.poll(currentRoute).toBe(AUTHORIZE_ROUTE);
    await expect
      .element(page.getByTestId('app-authorize-page'))
      .toMatchTextContent(/Podcast wants to access/);
  });

  it('opens the app when the marketplace asks to install one the site has', async () => {
    fakeInstallations([installation()]);
    await fakeMarketplace(MARKETPLACE);
    fakeSessionStart(installation().id, installation());
    await renderAdminApp(LISTING_ROUTE, marketplaceSite);
    await expect.element(appsScreen.frame()).toBeVisible();

    askToInstall();

    await expect.poll(currentRoute).toBe(APP_ROUTE);
  });

  it('shows the marketplace at Browse when it’s opened by its ID', async () => {
    fakeInstallations();
    await fakeMarketplace(MARKETPLACE);
    fakeSessionStart(MARKETPLACE.id, MARKETPLACE);

    await renderAdminApp(`/apps/${MARKETPLACE.id}`, marketplaceSite);

    await expect.poll(currentRoute).toBe('/apps/browse');
    await expect.element(appsScreen.footer()).not.toBeInTheDocument();
  });

  it('has no details page of its own, as it’s part of Admin', async () => {
    fakeInstallations();
    await fakeMarketplace(MARKETPLACE);

    await renderAdminApp(`/apps/details/${MARKETPLACE.id}`, marketplaceSite);

    await expect.poll(currentRoute).toBe('/apps/browse');
  });
});

describe('A site without a marketplace', () => {
  it('has no Browse, so goes to Apps', async () => {
    fakeInstallations();

    await renderAdminApp('/apps/browse/com.example.podcast', { labs });

    await expect.poll(currentRoute).toBe('/apps');
    await expect.element(appsScreen.emptyState()).toBeVisible();
    await expect.element(appsScreen.browseAppsLink()).not.toBeInTheDocument();
    await expect.element(appsScreen.sidebarBrowse()).not.toBeInTheDocument();
  });

  it('doesn’t link to Browse once apps are installed', async () => {
    fakeInstallations([installation()]);

    await renderAdminApp('/apps', { labs });

    await expect(appsScreen.rows()).toHaveCount(1);
    await expect.element(appsScreen.browseAppsLink()).not.toBeInTheDocument();
  });
});

describe('Approving an app the marketplace asked to install', () => {
  it('shows the app and what it can access, installs the version reviewed and opens it', async () => {
    const installations = fakeInstallations();
    fakePreview(previewResponse(preview({ manifest: manifest({ scopes: ['post:browse'] }) })));
    fakeSessionStart(installation().id, installation());
    const installApi = fakeAdminEndpoint('POST', '/apps/installations/', () => {
      installations.set([installation()]);
      return { app_installations: [installation()] };
    });

    await renderAdminApp(AUTHORIZE_ROUTE, marketplaceSite);

    const authorize = page.getByTestId('app-authorize-page');
    await expect.element(authorize).toMatchTextContent(/Podcast wants to access/);
    await expect.element(page.getByTestId('access-indicator')).toBeVisible();
    await expect.element(page.getByTestId('app-data-accessed-by')).toBeVisible();
    // A page of its own, without Admin's sidebar.
    await expect.element(page.getByTestId('admin-sidebar')).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Approve' }).click();

    await expect.poll(currentRoute).toBe(APP_ROUTE);
    expect(installApi.requests).toHaveLength(1);
    expect(installApi.requests[0].body).toMatchObject({
      app_installations: [{ manifest_url: MANIFEST_URL, digest: 'digest-1' }],
    });
  });

  it('installs nothing when denied, and goes back to the listing it came from', async () => {
    fakeInstallations();
    await fakeMarketplace(MARKETPLACE);
    fakePreview(previewResponse(preview()));
    const installApi = fakeAdminEndpoint('POST', '/apps/installations/', () => ({
      app_installations: [installation()],
    }));

    await renderAdminApp(AUTHORIZE_ROUTE, marketplaceSite);
    await page.getByRole('button', { name: 'Deny' }).click();

    await expect.poll(currentRoute).toBe(LISTING_ROUTE);
    expect(installApi.requests).toHaveLength(0);
  });

  it('goes back to Browse when the link names none of its routes', async () => {
    fakeInstallations();
    await fakeMarketplace(MARKETPLACE);
    fakePreview(previewResponse(preview()));

    await renderAdminApp(authorizeRoute(MANIFEST_URL, '/settings'), marketplaceSite);
    await page.getByRole('button', { name: 'Deny' }).click();

    await expect.poll(currentRoute).toBe('/apps/browse');
  });

  it('opens the app once it approves moving the site’s installation to it', async () => {
    fakeInstallations([installation({ manifest_url: 'https://old.example.com/ghost-app.json' })]);
    fakePreview(
      previewResponse(
        preview({
          installation: {
            ...existingOf(),
            manifest_url: 'https://old.example.com/ghost-app.json',
            changes: [{ kind: 'field', path: 'manifest_url', requires_approval: true }],
          },
        }),
      ),
    );
    fakeSessionStart(installation().id, installation());
    const approveApi = fakeAdminEndpoint('PUT', '/apps/installations/installation-1/', () => ({
      app_installations: [installation()],
    }));

    await renderAdminApp(AUTHORIZE_ROUTE, marketplaceSite);
    await page.getByRole('button', { name: 'Approve' }).click();

    await expect.poll(currentRoute).toBe(APP_ROUTE);
    expect(approveApi.requests).toHaveLength(1);
  });

  it('opens the app when the site has it already', async () => {
    fakeInstallations([installation()]);
    fakePreview(previewResponse(preview({ installation: existingOf() })));
    fakeSessionStart(installation().id, installation());

    await renderAdminApp(AUTHORIZE_ROUTE, marketplaceSite);

    await expect.poll(currentRoute).toBe(APP_ROUTE);
  });
});

/** The site's installation of the app, as a preview reports it. */
function existingOf(): NonNullable<AppInstallationPreview['installation']> {
  const current = installation();
  return {
    id: current.id,
    status: current.status,
    revision: current.revision,
    manifest_url: current.manifest_url,
    manifest: current.manifest,
    icon_data_url: current.icon_data_url,
    changes: [],
  };
}
