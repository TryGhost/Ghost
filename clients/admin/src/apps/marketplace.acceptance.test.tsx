import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import type { AppInstallationPreview } from '@tryghost/admin-x-framework/api/app-installations';
import {
  type AppFrameResult,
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
  fakeNoMarketplace,
  fakePreview,
  fakeSessionStart,
  installation,
  labs,
  manifest,
  preview,
  previewResponse,
} from './apps.test-utils';

const MARKETPLACE = installation({
  id: 'marketplace',
  slot: 'marketplace',
  app_id: 'org.example.marketplace',
  manifest: manifest({ id: 'org.example.marketplace', name: 'Marketplace' }),
});

const AUTHORIZE_ROUTE = authorizeRoute(MANIFEST_URL);

const refusal = (result: AppFrameResult<unknown>) =>
  'error' in result ? result.error : `answered ${JSON.stringify(result.value)}`;

describe('The marketplace at Browse', () => {
  it('shows the marketplace, which is part of Admin, so has no app footer', async () => {
    fakeInstallations();
    await fakeMarketplace(MARKETPLACE);

    await renderAdminApp('/apps/browse', { labs });

    await expect.element(appsScreen.frame()).toBeVisible();
    await expect.element(appsScreen.footer()).not.toBeInTheDocument();
  });

  it('opens Admin’s approval page in a new tab when the marketplace asks to install', async () => {
    fakeInstallations();
    await fakeMarketplace(MARKETPLACE);
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window);
    await renderAdminApp('/apps/browse', { labs });
    await expect.element(appsScreen.frame()).toBeVisible();

    expect(
      refusal(await callAppFrame(APP_ORIGIN, 'open', { install: { manifest_url: MANIFEST_URL } })),
    ).toBe('answered undefined');

    expect(open).toHaveBeenCalledOnce();
    const [url, target] = open.mock.calls[0];
    expect(target).toBe('_blank');
    expect(String(url)).toContain(`#${AUTHORIZE_ROUTE}`);
    // Browse stays where it was, in the tab that asked.
    expect(currentRoute()).toBe('/apps/browse');
  });

  it('opens the approval page in this tab when the browser blocks a new one', async () => {
    fakeInstallations();
    await fakeMarketplace(MARKETPLACE);
    fakePreview(previewResponse(preview()));
    vi.spyOn(window, 'open').mockReturnValue(null);
    await renderAdminApp('/apps/browse', { labs });
    await expect.element(appsScreen.frame()).toBeVisible();

    // Admin may leave Browse before the call returns to the marketplace.
    void callAppFrame(APP_ORIGIN, 'open', { install: { manifest_url: MANIFEST_URL } }).catch(
      () => {},
    );

    await expect.poll(currentRoute).toBe(AUTHORIZE_ROUTE);
    await expect
      .element(page.getByTestId('app-authorize-page'))
      .toMatchTextContent(/Podcast wants to access/);
  });

  it('reads the installations again when the publisher comes back to Browse', async () => {
    const installations = fakeInstallations();
    await fakeMarketplace(MARKETPLACE);
    await renderAdminApp('/apps/browse', { labs });
    await expect.element(appsScreen.frame()).toBeVisible();
    await expect.element(appsScreen.sidebarBrowse()).toBeVisible();

    // Approved in the tab the marketplace opened.
    installations.set([installation()]);
    document.dispatchEvent(new Event('visibilitychange'));

    await expect.element(appsScreen.sidebarBrowse()).not.toBeInTheDocument();
  });

  it('shows the marketplace at Browse when it’s opened by its ID', async () => {
    fakeInstallations();
    await fakeMarketplace(MARKETPLACE);
    fakeSessionStart(MARKETPLACE.id, MARKETPLACE);

    await renderAdminApp(`/apps/${MARKETPLACE.id}`, { labs });

    await expect.poll(currentRoute).toBe('/apps/browse');
    await expect.element(appsScreen.footer()).not.toBeInTheDocument();
  });

  it('has no details page of its own, as it’s part of Admin', async () => {
    fakeInstallations();
    await fakeMarketplace(MARKETPLACE);

    await renderAdminApp(`/apps/details/${MARKETPLACE.id}`, { labs });

    await expect.poll(currentRoute).toBe('/apps/browse');
  });
});

describe('Approving an app the marketplace asked to install', () => {
  it('shows the app and what it can access, and installs the version reviewed', async () => {
    const installations = fakeInstallations();
    fakeNoMarketplace();
    fakePreview(previewResponse(preview({ manifest: manifest({ scopes: ['post:browse'] }) })));
    const installApi = fakeAdminEndpoint('POST', '/apps/installations/', () => {
      installations.set([installation()]);
      return { app_installations: [installation()] };
    });

    await renderAdminApp(AUTHORIZE_ROUTE, { labs });

    const authorize = page.getByTestId('app-authorize-page');
    await expect.element(authorize).toMatchTextContent(/Podcast wants to access/);
    await expect.element(authorize).toMatchTextContent('By Example Audio');
    await expect.element(page.getByTestId('access-indicator')).toBeVisible();
    // A page of its own, without Admin's sidebar.
    await expect.element(page.getByTestId('admin-sidebar')).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Approve' }).click();

    await expect.element(authorize).toMatchTextContent('Podcast is installed');
    expect(installApi.requests).toHaveLength(1);
    expect(installApi.requests[0].body).toMatchObject({
      app_installations: [{ manifest_url: MANIFEST_URL, digest: 'digest-1' }],
    });
  });

  it('installs nothing when denied, and goes back to Browse', async () => {
    fakeInstallations();
    fakeNoMarketplace();
    fakePreview(previewResponse(preview()));
    const installApi = fakeAdminEndpoint('POST', '/apps/installations/', () => ({
      app_installations: [installation()],
    }));

    await renderAdminApp(AUTHORIZE_ROUTE, { labs });
    await page.getByRole('button', { name: 'Deny' }).click();

    await expect.poll(currentRoute).toBe('/apps/browse');
    expect(installApi.requests).toHaveLength(0);
  });

  it('says the changes are approved when it moves the site’s installation to the app', async () => {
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
    const approveApi = fakeAdminEndpoint('PUT', '/apps/installations/installation-1/', () => ({
      app_installations: [installation()],
    }));

    await renderAdminApp(AUTHORIZE_ROUTE, { labs });
    await page.getByRole('button', { name: 'Approve' }).click();

    await expect
      .element(page.getByTestId('app-authorize-page'))
      .toMatchTextContent('Changes to Podcast approved');
    expect(approveApi.requests).toHaveLength(1);
  });

  it('says so when the app is already installed', async () => {
    fakeInstallations([installation()]);
    fakePreview(previewResponse(preview({ installation: existingOf() })));

    await renderAdminApp(AUTHORIZE_ROUTE, { labs });

    await expect
      .element(page.getByTestId('app-authorize-page'))
      .toMatchTextContent('Podcast is already installed');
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
