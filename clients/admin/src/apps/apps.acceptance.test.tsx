import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type {
  AppInstallation,
  AppInstallationHistoryEntry,
} from '@tryghost/admin-x-framework/api/app-installations';
import {
  type AppFrameResult,
  allowUnhandledRequests,
  callAppFrame,
  callHostRaw,
  configResponse,
  currentRoute,
  currentUserResponse,
  fakeAdminEndpoint,
  fakeAdminStats,
  fakeEditorChrome,
  fakeFrameOrigin,
  fakeTags,
  post,
  holdModuleLoads,
  postFrameForm,
  reloadFrame,
  renderAdminApp,
  settingsResponse,
  settleTransitions,
  siteResponse,
  staffRole,
} from '@test-utils/acceptance';
import { editorScreen } from '@/editor/editor.screen';
import { sidebarScreen } from '@/layout/sidebar.screen';
import { APP_FRAME_SANDBOX, appFrameTimeouts } from './lib/frame';
import { appsScreen } from './apps.screen';
import {
  APP_ORIGIN,
  APP_PAGE_URL,
  ICON_DATA_URL,
  ICON_URL,
  MANIFEST_URL,
  failAppFrame,
  fakeAppFrame,
  fakeAppPage,
  fakeInstallations,
  fakeSessionStart,
  imageSources,
  SESSION_TOKEN,
  installation,
  labs,
  manifest,
  pendingPreview,
  readPath,
} from './apps.test-utils';

const DETAILS_ROUTE = '/apps/details/installation-1';
const APP_ROUTE = '/apps/installation-1';

const jamie = { id: 'user-1', name: 'Jamie Larson' };

const entry = (
  id: string,
  event: AppInstallationHistoryEntry['event'],
  createdAt: string,
  overrides: Partial<AppInstallationHistoryEntry> = {},
): AppInstallationHistoryEntry => ({
  id,
  event,
  actor: event === 'updated' || event === 'suspended' ? null : jamie,
  created_at: createdAt,
  ...overrides,
});

const installedOn = (createdAt: string) => entry('h1', 'installed', createdAt);

const fakeDetails = (read: AppInstallation) =>
  fakeAdminEndpoint('GET', readPath(read.id), () => ({ app_installations: [read] }));

const apiError = (status: number, message: string, code?: string, details?: unknown) =>
  new Response(JSON.stringify({ errors: [{ message, ...(code ? { code } : {}), details }] }), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const roleDenied = () =>
  new Response(
    JSON.stringify({
      errors: [
        {
          type: 'NoPermissionError',
          message: 'You do not have permission to read app_installations',
        },
      ],
    }),
    { status: 403, headers: { 'content-type': 'application/json' } },
  );

/** How Ghost turns away the apps routes while the `apps` flag is off: a 404 without a code. */
const appsTurnedOff = () =>
  new Response(
    JSON.stringify({
      errors: [{ type: 'NotFoundError', message: 'Resource could not be found.' }],
    }),
    { status: 404, headers: { 'content-type': 'application/json' } },
  );

/**
 * Sets `appFrameTimeouts.ready` to `ms` while `run` runs, or until `run` calls `restore` to give
 * the rest of the spec the usual timeout.
 */
async function withReadyTimeout(ms: number, run: (restore: () => void) => Promise<void>) {
  const previous = appFrameTimeouts.ready;
  const restore = () => {
    appFrameTimeouts.ready = previous;
  };
  appFrameTimeouts.ready = ms;
  try {
    await run(restore);
  } finally {
    restore();
  }
}

/** The app page's current state, read from inside its frame. */
const appState = () => callAppFrame(APP_ORIGIN, 'state');

/**
 * The error a call from the app's page was refused with, or the value it returned if it wasn't
 * refused.
 */
const refusal = (result: AppFrameResult<unknown>) =>
  'error' in result ? result.error : `answered ${JSON.stringify(result.value)}`;

/** The value a call from the app's page returned. Fails the spec if the call was refused. */
function answer<Value>(result: AppFrameResult<Value>): Value {
  if ('error' in result) {
    throw new Error(`Refused: ${result.error}`);
  }
  return result.value;
}

const fakeUninstall = (id = 'installation-1') =>
  fakeAdminEndpoint(
    'DELETE',
    `/apps/installations/${id}/`,
    () => new Response(null, { status: 204 }),
  );

describe('Managing apps', () => {
  // The sidebar lists the installed apps on every screen. Specs that need installed apps fake their
  // own.
  beforeEach(() => {
    fakeInstallations();
  });

  it('adds Apps to the sidebar for Administrators, only with the apps flag', async () => {
    await renderAdminApp('/apps', { labs });
    await expect.element(appsScreen.sidebarLink()).toBeVisible();
  });

  it('leaves Apps out of the sidebar without the apps flag', async () => {
    fakeTags([]);
    await renderAdminApp('/tags');
    await expect.element(page.getByTestId('admin-sidebar')).toBeVisible();
    await expect.element(appsScreen.sidebarLink()).not.toBeInTheDocument();
  });

  it('leaves Apps out of the sidebar for staff who can’t manage apps', async () => {
    const me = currentUserResponse();
    me.users[0].roles = [staffRole({ name: 'Editor' })];
    fakeTags([]);

    await renderAdminApp('/tags', { labs, boot: { browseMe: { response: me } } });

    await expect.element(page.getByTestId('admin-sidebar')).toBeVisible();
    await expect.element(appsScreen.sidebarLink()).not.toBeInTheDocument();
  });

  it('hides Browse without a configured Marketplace', async () => {
    await renderAdminApp('/apps', { labs });
    await expect.element(appsScreen.emptyState()).toBeVisible();
    await expect.element(appsScreen.browseAppsLink()).not.toBeInTheDocument();
    await expect.element(appsScreen.sidebarBrowse()).not.toBeInTheDocument();
  });

  const marketplace = installation({
    provider: { placement: 'marketplace', management: 'hidden' },
    app_id: 'org.ghost.marketplace',
    manifest: manifest({
      id: 'org.ghost.marketplace',
      name: 'Marketplace',
      scopes: ['app:browse'],
    }),
  });

  it('provisions the configured Marketplace and opens its sandbox without attribution', async () => {
    const installed = fakeInstallations([], true);
    const provision = fakeAdminEndpoint('POST', '/apps/providers/marketplace/', () => {
      installed.set([marketplace]);
      return { app_installations: [marketplace] };
    });
    await fakeAppPage(marketplace);
    await renderAdminApp('/apps', { labs });
    await appsScreen.browseAppsLink().click();
    await expect.element(appsScreen.frame()).toBeVisible();
    await expect.poll(currentRoute).toBe(APP_ROUTE);
    await expect.element(appsScreen.sidebarBrowse()).toHaveAttribute('aria-current', 'page');
    await expect.element(appsScreen.sidebarApp('Marketplace')).not.toBeInTheDocument();
    expect(provision.requests).toHaveLength(1);
    expect(provision.requests[0].body).toEqual({ app_installations: [{}] });
    await expect.element(appsScreen.footer()).not.toBeInTheDocument();
  });

  it('keeps compatible installations visible when one manifest requires a newer Admin', async () => {
    fakeAdminEndpoint('GET', '/apps/installations/', {
      app_installations: [
        installation(),
        { ...marketplace, manifest: { ...marketplace.manifest, scopes: ['future:read'] } },
      ],
    });
    await renderAdminApp('/apps', { labs });
    await expect.element(appsScreen.row('Podcast')).toBeVisible();
    expect(appsScreen.rows().elements()).toHaveLength(1);
  });

  it('explains how to resolve a publisher-installed Marketplace conflict', async () => {
    fakeInstallations([], true);
    fakeAdminEndpoint(
      'POST',
      '/apps/providers/marketplace/',
      apiError(409, 'Already installed', 'APP_MARKETPLACE_MANUAL_INSTALL'),
    );
    await renderAdminApp('/apps/browse', { labs });
    await expect.element(page.getByText(/Marketplace was installed manually/)).toBeVisible();
  });

  it('refuses malformed Marketplace availability before provisioning', async () => {
    fakeAdminEndpoint('GET', '/apps/installations/', {
      app_installations: [],
      meta: { marketplace: 'true' },
    });
    const provision = fakeAdminEndpoint('POST', '/apps/providers/marketplace/', {
      app_installations: [marketplace],
    });
    await renderAdminApp('/apps/browse', { labs });
    await expect.element(page.getByText('Couldn’t open Marketplace')).toBeVisible();
    expect(provision.requests).toHaveLength(0);
  });

  it('keeps Browse on the retry screen when provisioning returns an invalid route ID', async () => {
    fakeInstallations([], true);
    fakeAdminEndpoint('POST', '/apps/providers/marketplace/', {
      app_installations: [{ ...marketplace, id: 'bad/id' }],
    });
    await renderAdminApp('/apps/browse', { labs });
    await expect.element(page.getByText('Couldn’t open Marketplace')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    expect(currentRoute()).toBe('/apps/browse');
  });

  it('preserves the development warning on a provider page', async () => {
    const dev = { ...marketplace, manifest: manifest({ development: true }) };
    fakeInstallations([dev], true);
    await fakeAppPage(dev);
    await renderAdminApp(APP_ROUTE, { labs });
    await expect.element(appsScreen.footerDevelopmentBadge()).toBeVisible();
    await expect.element(appsScreen.footer()).not.toMatchTextContent('Example Audio');
  });

  it('keeps Browse but omits Marketplace from Apps and the sidebar', async () => {
    fakeInstallations([marketplace], true);
    await renderAdminApp('/apps', { labs });
    await expect.element(appsScreen.browseAppsLink()).toBeVisible();
    await expect.element(appsScreen.emptyState()).toBeVisible();
    await expect.element(appsScreen.sidebarBrowse()).toBeVisible();
    await expect.element(appsScreen.sidebarApp('Marketplace')).not.toBeInTheDocument();
    await expect.element(appsScreen.rows()).not.toBeInTheDocument();
  });

  it('links a missing app to its listing in the configured Marketplace', async () => {
    fakeInstallations([marketplace], true);
    fakeAdminEndpoint('POST', '/apps/providers/marketplace/', () => ({
      app_installations: [marketplace],
    }));
    await fakeAppPage(marketplace);
    await renderAdminApp('/apps/open/org.ghost.missing', { labs });
    await page.getByRole('link', { name: 'View in Marketplace' }).click();
    await expect.poll(currentRoute).toBe(APP_ROUTE + '/#/org.ghost.missing');
    await expect.element(appsScreen.frame()).toBeVisible();
  });

  it('hides Browse without the apps flag', async () => {
    await renderAdminApp('/apps/browse');

    await expect.element(page.getByText('Page not found')).toBeVisible();
    await expect.element(appsScreen.browsePage()).not.toBeInTheDocument();
  });

  it('sends staff who can’t manage apps away from Browse', async () => {
    const me = currentUserResponse();
    me.users[0].roles = [staffRole({ name: 'Editor' })];

    await renderAdminApp('/apps/browse', { labs, boot: { browseMe: { response: me } } });

    await expect.poll(currentRoute).toBe('/site');
    await expect.element(appsScreen.browsePage()).not.toBeInTheDocument();
  });

  it('opens an app from the list, in a sandboxed frame from the app’s own URL', async () => {
    fakeInstallations([installation()]);
    const { sessionsApi, readApi } = await fakeAppPage(installation());

    await renderAdminApp('/apps', { labs });
    // The review and the details page mark the developer as unverified; every app is for now,
    // so the list doesn't repeat it.
    await expect.element(appsScreen.row('Podcast')).toMatchTextContent('Example Audio');
    await expect.element(appsScreen.unverifiedDeveloperBadge()).not.toBeInTheDocument();
    await appsScreen.row('Podcast').getByText('Publish episodes and embed players.').click();

    await expect.poll(currentRoute).toBe(APP_ROUTE);
    const frame = appsScreen.frame();
    await expect.element(frame).toBeVisible();
    // Opening the page starts a session, which re-checks the app before any of it loads and returns
    // the installation. Nothing else is read to open the app.
    expect(sessionsApi.requests).toHaveLength(1);
    expect(readApi.requests).toHaveLength(0);
    await expect.element(frame).toHaveAttribute('src', APP_PAGE_URL);
    await expect.element(frame).toHaveAttribute('sandbox', APP_FRAME_SANDBOX);
    // Popups stay sandboxed, so one can't navigate Admin's tab, and neither can the frame.
    expect(APP_FRAME_SANDBOX.split(' ').sort()).toEqual([
      'allow-downloads',
      'allow-forms',
      'allow-popups',
      'allow-same-origin',
      'allow-scripts',
    ]);
    await expect.element(frame).toHaveAttribute('allow', expect.stringContaining("camera 'none'"));
    // On for every origin unless refused, so the frame must say so.
    await expect
      .element(frame)
      .toHaveAttribute('allow', expect.stringContaining("browsing-topics 'none'"));
    await expect
      .element(frame)
      .toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  });

  it('lets the app’s page open the share sheet, but not a page on another origin it goes to', async () => {
    const elsewhere = 'https://elsewhere.example';
    await fakeAppPage(installation());
    await fakeFrameOrigin(
      elsewhere,
      '<!doctype html><script>window.__app = { canShare: () => navigator.canShare({ url: location.href }) };</script>',
    );

    await renderAdminApp(APP_ROUTE, { labs });
    await expect.element(appsScreen.frame()).toBeVisible();
    expect(await callAppFrame(APP_ORIGIN, 'canShare')).toBe(true);

    await callAppFrame(APP_ORIGIN, 'followLink', `${elsewhere}/page`);
    // Retried until the page there has loaded.
    await expect.poll(() => callAppFrame(elsewhere, 'canShare').catch(() => undefined)).toBe(false);
  });

  it.each([
    { admin7Design: false, edge: false },
    { admin7Design: false, edge: true },
    { admin7Design: true, edge: false },
    { admin7Design: true, edge: true },
  ])(
    'opens from blank action-cell space with admin7Design $admin7Design and edge $edge',
    async ({ admin7Design, edge }) => {
      fakeInstallations([installation()]);
      fakeAdminStats.memberCount();
      fakeAdminStats.mrr();
      await fakeAppPage(installation());
      await renderAdminApp('/apps', { labs: { ...labs, admin7Design } });
      const row = appsScreen.row('Podcast');
      await expect.element(row).toBeVisible();
      const bounds = row.element().getBoundingClientRect();
      await row.click({ position: { x: bounds.width + (edge ? 8 : -8), y: bounds.height - 4 } });
      await expect.poll(currentRoute).toBe(APP_ROUTE);
      await expect.element(appsScreen.frame()).toBeVisible();
    },
  );

  it('opens an app’s details from the row’s menu, and the app from its details', async () => {
    fakeInstallations([installation()]);
    await fakeAppPage(installation({ history: [installedOn('2026-10-01T10:00:00.000Z')] }));

    await renderAdminApp('/apps', { labs });
    await appsScreen.rowActions('Podcast').click();
    await appsScreen.detailsMenuItem().click();

    await expect.poll(currentRoute).toBe(DETAILS_ROUTE);
    await expect.element(appsScreen.details()).toMatchTextContent('Podcast');
    await appsScreen.openLink().click();

    await expect.poll(currentRoute).toBe(APP_ROUTE);
    await expect.element(appsScreen.frame()).toBeVisible();
  });

  it('starts the app with the site, the staff user, the theme, its approved scopes and its own route', async () => {
    await fakeAppPage(
      installation({
        revision: 3,
        manifest: { ...installation().manifest, scopes: ['post:browse', 'tag:browse'] },
      }),
    );

    await renderAdminApp(`${APP_ROUTE}/episodes/12?tab=notes`, { labs });
    await expect.element(appsScreen.frame()).toBeVisible();

    const { site } = siteResponse();
    const [me] = currentUserResponse().users;
    const setting = (key: string) =>
      settingsResponse().settings.find((candidate) => candidate.key === key)?.value;
    const { context } = await appState();
    expect(context).toEqual({
      site: {
        url: site.url,
        title: site.title,
        timezone: setting('timezone'),
        locale: site.locale,
      },
      // The signed-in Owner, by ID and role only: no name, no email.
      user: { id: me.id, role: 'Owner' },
      theme: { mode: 'light', accent_color: setting('accent_color') },
      session: { revision: 3 },
      // What the approved manifest lists, which Ghost holds the app's calls to.
      scopes: ['post:browse', 'tag:browse'],
      path: '/episodes/12?tab=notes',
    });
  });

  it('keeps the frame hidden until the app has started', async () => {
    // The page loads at once, but takes a while to start.
    await fakeAppPage(installation(), { flags: { connectDelayMs: 600 } });

    await renderAdminApp(APP_ROUTE, { labs });

    // The frame is in the document so it loads, but hidden and unreachable while the app starts.
    const frame = appsScreen.frame();
    await expect.element(frame).toBeInTheDocument();
    await expect.element(frame).toHaveAttribute('aria-hidden', 'true');
    await expect.element(frame).not.toBeVisible();

    await expect.element(frame).toBeVisible();
    await expect.element(frame).toHaveAttribute('aria-hidden', 'false');
  });

  it('shows an app as unresponsive when it never sends a hello, and tries again', async () => {
    await withReadyTimeout(300, async (restore) => {
      const { sessionsApi } = await fakeAppPage(installation(), { flags: { silent: true } });
      await renderAdminApp(APP_ROUTE, { labs });

      await expect
        .element(appsScreen.notResponding())
        .toMatchTextContent('Podcast isn’t responding');
      await expect.element(appsScreen.frame()).not.toBeInTheDocument();

      // The retry gets the usual time, so a slow runner can't fail it.
      restore();
      await fakeAppFrame();
      await appsScreen.tryAgainButton().click();

      await expect.element(appsScreen.frame()).toBeVisible();
      // Trying again reloads the page within the same session.
      expect(sessionsApi.requests).toHaveLength(1);
    });
  });

  it('shows an app as unresponsive when its server can’t be reached', async () => {
    await withReadyTimeout(300, async () => {
      await fakeAppPage(installation());
      // A server that can't be reached means the hello never arrives.
      await failAppFrame();

      await renderAdminApp(APP_ROUTE, { labs });

      await expect
        .element(appsScreen.notResponding())
        .toMatchTextContent('Podcast isn’t responding');
      await expect.element(appsScreen.frame()).not.toBeInTheDocument();
    });
  });

  it('keeps a started app open after the start timeout passes', async () => {
    // Short, so the spec doesn't wait long for the timeout, but long enough for the app to start
    // first on a slow runner.
    await withReadyTimeout(1_000, async () => {
      await fakeAppPage(installation());
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      await new Promise<void>((resolve) => {
        setTimeout(resolve, 1_200);
      });

      await expect.element(appsScreen.frame()).toBeVisible();
      await expect.element(appsScreen.notResponding()).not.toBeInTheDocument();
    });
  });

  it('refuses to frame an app whose page is on Admin’s own address', async () => {
    // Accepted before Admin moved here, say. Nothing of it loads: no frame, no page fetch.
    const onAdmin = manifest({
      surfaces: [{ type: 'admin_page', url: `${window.location.origin}/ghost/app/` }],
    });
    fakeSessionStart('installation-1', installation({ manifest: onAdmin }));

    await renderAdminApp(APP_ROUTE, { labs });

    await expect.element(appsScreen.notFramed()).toMatchTextContent('Podcast can’t open here');
    await expect.element(appsScreen.frame()).not.toBeInTheDocument();
  });

  it('refuses to frame an app whose page is on another port of Admin’s host', async () => {
    // An older Ghost accepted this, as it refused only Admin's exact origin. The page would
    // be sent Admin's session cookie, which ignores the port.
    const { protocol, hostname, port } = window.location;
    const otherPort = port === '8443' ? '8444' : '8443';
    const onAdminHost = manifest({
      surfaces: [{ type: 'admin_page', url: `${protocol}//${hostname}:${otherPort}/app/` }],
    });
    fakeSessionStart('installation-1', installation({ manifest: onAdminHost }));

    await renderAdminApp(APP_ROUTE, { labs });

    await expect.element(appsScreen.notFramed()).toBeVisible();
    await expect.element(appsScreen.frame()).not.toBeInTheDocument();
  });

  it('refuses to frame an app whose page is on the site’s address', async () => {
    // Admin isn't necessarily served from the site's address, so that one is read.
    const site = siteResponse();
    site.site.url = 'https://blog.example.com/';
    const onSite = manifest({
      surfaces: [{ type: 'admin_page', url: 'https://blog.example.com/app/' }],
    });
    fakeSessionStart('installation-1', installation({ manifest: onSite }));

    await renderAdminApp(APP_ROUTE, { labs, boot: { browseSite: { response: site } } });

    await expect.element(appsScreen.notFramed()).toBeVisible();
    await expect.element(appsScreen.frame()).not.toBeInTheDocument();
  });

  it('sends staff who can’t manage apps away from an app’s page, without reading it', async () => {
    const me = currentUserResponse();
    me.users[0].roles = [staffRole({ name: 'Editor' })];

    // No session is faked: a request to start one would fail the test.
    await renderAdminApp(APP_ROUTE, { labs, boot: { browseMe: { response: me } } });

    await expect.poll(currentRoute).toBe('/site');
    await expect.element(appsScreen.frame()).not.toBeInTheDocument();
  });

  it('shows a standalone review from the session for a suspended app, and loads the app once approved', async () => {
    const suspended = installation({ status: 'suspended', revision: 1 });
    fakeInstallations([suspended]);
    const { sessionsApi, set } = await fakeAppPage(suspended);
    const previewApi = fakeAdminEndpoint('POST', '/apps/installations/preview/', {});
    const approved = installation({ manifest: manifest({ name: 'Podcasts' }), revision: 2 });
    const approveApi = fakeAdminEndpoint('PUT', '/apps/installations/installation-1/', () => {
      set(approved);
      return { app_installations: [approved] };
    });

    await renderAdminApp(APP_ROUTE, { labs });

    await expect.element(appsScreen.needsApproval()).toMatchTextContent('Review changes');
    await expect.element(appsScreen.frame()).not.toBeInTheDocument();
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('admin-sidebar')).not.toBeInTheDocument();
    // The review opens straight away, in place of the app, and the URL stays on the app's route.
    await expect.element(appsScreen.approveChangesButton()).toBeVisible();
    await expect.element(appsScreen.changes()).toMatchTextContent('NameWas: PodcastNow: Podcasts');
    expect(currentRoute()).toBe(APP_ROUTE);

    await appsScreen.approveChangesButton().click();

    await expect.element(page.getByText('Changes to Podcasts approved')).toBeVisible();
    await expect.element(appsScreen.frame()).toBeVisible();
    expect(currentRoute()).toBe(APP_ROUTE);
    expect(approveApi.requests.map(({ body }) => body)).toEqual([
      { app_installations: [{ manifest_url: MANIFEST_URL, digest: 'digest-2', revision: 1 }] },
    ]);
    // Approving starts a new session, pinned to the approved revision.
    expect(sessionsApi.requests).toHaveLength(2);
    expect((await appState()).context?.session).toEqual({ revision: 2 });
    // The session's review is the one shown, so Ghost isn't asked for another.
    expect(previewApi.requests).toHaveLength(0);
  });

  it('leaves the page explaining why when the review is closed, and reviews again in a new session', async () => {
    const suspended = installation({ status: 'suspended', revision: 1 });
    const { sessionsApi } = await fakeAppPage(suspended);

    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    await renderAdminApp(APP_ROUTE, { labs: { ...labs, admin7Design: true } });
    await expect.element(appsScreen.approveChangesButton()).toBeVisible();
    await expect.element(page.getByTestId('admin-sidebar')).not.toBeInTheDocument();
    await appsScreen.cancelButton().click();

    await expect.element(appsScreen.installDialog()).not.toBeInTheDocument();
    await expect.element(appsScreen.needsApproval()).toMatchTextContent('Podcast needs approval');

    await appsScreen.reviewChangesButton().click();

    await expect.element(appsScreen.approveChangesButton()).toBeVisible();
    expect(sessionsApi.requests).toHaveLength(2);
  });

  it.each([
    ['active', 'initial'],
    ['uninstalled', 'initial'],
    ['uninstalled', 'refreshed'],
  ] as const)(
    'checks the installation on direct Cancel when the app became %s during the %s review',
    async (status, review) => {
      const { set, sessionsApi } = await fakeAppPage(
        installation({ status: 'suspended', revision: 1 }),
      );
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.approveChangesButton()).toBeVisible();

      if (review === 'refreshed') {
        fakeAdminEndpoint('PUT', '/apps/installations/installation-1/', () => {
          set(installation({ status: 'suspended', revision: 2 }));
          return apiError(409, 'The installation changed.', 'APP_INSTALLATION_CHANGED');
        });
        await appsScreen.approveChangesButton().click();
        await expect.element(appsScreen.notice()).toBeVisible();
      }
      const starts = sessionsApi.requests.length;
      set(installation({ status, revision: review === 'refreshed' ? 3 : 2 }));
      await appsScreen.cancelButton().click();

      if (status === 'uninstalled') {
        await expect.element(appsScreen.notInstalled()).toBeVisible();
        expect(sessionsApi.requests).toHaveLength(starts);
      } else {
        await expect.element(appsScreen.frame()).toBeVisible();
        expect((await appState()).context?.session).toEqual({ revision: 2 });
      }
    },
  );

  it('shows lost app access on direct Cancel if the administrator’s role changed during review', async () => {
    const suspended = installation({ status: 'suspended', revision: 1 });
    const { sessionsApi } = await fakeAppPage(suspended);
    await renderAdminApp(APP_ROUTE, { labs });
    await expect.element(appsScreen.approveChangesButton()).toBeVisible();

    fakeAdminEndpoint('GET', readPath(suspended.id), roleDenied);
    await appsScreen.cancelButton().click();

    await expect.element(page.getByTestId('apps-access-denied')).toBeVisible();
    await expect.element(appsScreen.reviewChangesButton()).not.toBeInTheDocument();
    expect(sessionsApi.requests).toHaveLength(1);
  });

  it('loads a suspended app when its changes were withdrawn after the review was closed', async () => {
    const suspended = installation({ status: 'suspended', revision: 1 });
    const { sessionsApi, set } = await fakeAppPage(suspended);

    await renderAdminApp(APP_ROUTE, { labs });
    await expect.element(appsScreen.approveChangesButton()).toBeVisible();
    await appsScreen.cancelButton().click();
    await expect.element(appsScreen.installDialog()).not.toBeInTheDocument();

    // The developer reverts the manifest, so the next session's re-check resumes the app.
    set(installation({ revision: 2 }));
    await appsScreen.reviewChangesButton().click();

    await expect.element(appsScreen.frame()).toBeVisible();
    await expect.element(appsScreen.installDialog()).not.toBeInTheDocument();
    expect(currentRoute()).toBe(APP_ROUTE);
    expect(sessionsApi.requests).toHaveLength(2);
  });

  it.each(['direct visit', 'cross-link'])(
    'can cancel while a stale approval is refreshing after a %s',
    async (source) => {
      const target = installation({
        id: 'installation-2',
        app_id: 'org.ghost.logbook',
        status: 'suspended',
      });
      const listing = APP_ROUTE + '/episodes/12';
      fakeInstallations([installation(), target]);
      await fakeAppPage(installation());
      fakeSessionStart(target.id, target);
      if (source === 'cross-link') {
        await renderAdminApp(listing, { labs });
        await expect.element(appsScreen.frame()).toBeVisible();
        void callAppFrame(APP_ORIGIN, 'open', { app: { id: target.app_id } }).catch(() => {});
      } else {
        await renderAdminApp('/apps/installation-2', { labs });
      }
      await expect.element(appsScreen.approveChangesButton()).toBeVisible();
      fakeAdminEndpoint('PUT', '/apps/installations/installation-2/', () =>
        apiError(409, 'The installation changed.', 'APP_INSTALLATION_CHANGED'),
      );
      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      const refresh = fakeAdminEndpoint(
        'POST',
        '/apps/installations/installation-2/sessions/',
        async () => {
          await pending;
          return {
            app_sessions: [{ installation: target, preview: pendingPreview(target), token: null }],
          };
        },
      );
      try {
        await appsScreen.approveChangesButton().click();
        await expect.poll(() => refresh.requests.length).toBe(1);
        const cancel = page
          .getByTestId('app-refreshing-review')
          .getByRole('button', { name: 'Cancel' });
        await expect.element(cancel).toBeVisible();
        if (source === 'cross-link') {
          await userEvent.keyboard('{Escape}');
          await expect.poll(currentRoute).toBe(listing);
          await expect.element(appsScreen.frame()).toBeVisible();
        } else {
          await cancel.click();
          await expect.element(appsScreen.reviewChangesButton()).toBeVisible();
          expect(currentRoute()).toBe('/apps/installation-2');
        }
      } finally {
        release();
      }
    },
  );

  it.each(['approved', 'uninstalled'])(
    'shows the current app state after cancelling a refresh when another administrator %s it',
    async (outcome) => {
      const suspended = installation({ status: 'suspended', revision: 1 });
      const { set } = await fakeAppPage(suspended);
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.approveChangesButton()).toBeVisible();

      const active = installation({ revision: 2 });
      fakeAdminEndpoint('PUT', '/apps/installations/installation-1/', () => {
        if (outcome === 'uninstalled') {
          return apiError(409, 'This app has been uninstalled.', 'APP_INSTALLATION_UNINSTALLED');
        }
        set(active);
        return apiError(409, 'The installation changed.', 'APP_INSTALLATION_CHANGED');
      });
      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      fakeAdminEndpoint('POST', '/apps/installations/installation-1/sessions/', async () => {
        await pending;
        if (outcome === 'uninstalled') {
          return apiError(404, 'This app is not installed.', 'APP_NOT_INSTALLED');
        }
        return { app_sessions: [{ installation: active, preview: null, token: SESSION_TOKEN }] };
      });
      try {
        await appsScreen.approveChangesButton().click();
        await page
          .getByTestId('app-refreshing-review')
          .getByRole('button', { name: 'Cancel' })
          .click();
        await expect.element(appsScreen.reviewChangesButton()).toBeVisible();
      } finally {
        release();
      }

      if (outcome === 'uninstalled') {
        await expect.element(appsScreen.notInstalled()).toBeVisible();
      } else {
        await expect.element(appsScreen.frame()).toBeVisible();
        expect((await appState()).context?.session).toEqual({ revision: 2 });
      }
    },
  );

  it('can return to the calling listing if refreshing the approval fails', async () => {
    const target = installation({
      id: 'installation-2',
      app_id: 'org.ghost.logbook',
      status: 'suspended',
    });
    const listing = APP_ROUTE + '/episodes/12';
    fakeInstallations([installation(), target]);
    await fakeAppPage(installation());
    fakeSessionStart(target.id, target);
    await renderAdminApp(listing, { labs });
    await expect.element(appsScreen.frame()).toBeVisible();
    void callAppFrame(APP_ORIGIN, 'open', { app: { id: target.app_id } }).catch(() => {});
    await expect.element(appsScreen.approveChangesButton()).toBeVisible();
    fakeAdminEndpoint('PUT', '/apps/installations/installation-2/', () =>
      apiError(409, 'The installation changed.', 'APP_INSTALLATION_CHANGED'),
    );
    fakeAdminEndpoint('POST', '/apps/installations/installation-2/sessions/', () =>
      apiError(409, 'Could not load the app’s manifest.', 'APP_MANIFEST_UNREACHABLE'),
    );
    await appsScreen.approveChangesButton().click();
    await expect.element(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(currentRoute).toBe(listing);
    await expect.element(appsScreen.frame()).toBeVisible();
  });

  it('starts a new session when Ghost finds the review outdated, and loads the app it resumed', async () => {
    const suspended = installation({ status: 'suspended', revision: 1 });
    const { sessionsApi, set } = await fakeAppPage(suspended);
    const resumed = installation({ revision: 2 });
    fakeAdminEndpoint('PUT', '/apps/installations/installation-1/', () => {
      set(resumed);
      return apiError(409, 'The app changed.', 'APP_MANIFEST_CHANGED');
    });

    await renderAdminApp(APP_ROUTE, { labs });
    await appsScreen.approveChangesButton().click();

    await expect.element(appsScreen.frame()).toBeVisible();
    await expect.element(appsScreen.installDialog()).not.toBeInTheDocument();
    expect(sessionsApi.requests).toHaveLength(2);
    expect((await appState()).context?.session).toEqual({ revision: 2 });
  });

  it('starts a new session when Ghost finds the review outdated, and reviews the newer changes', async () => {
    const suspended = installation({ status: 'suspended', revision: 1 });
    const { sessionsApi, set } = await fakeAppPage(suspended);
    const newer = installation({ status: 'suspended', revision: 2 });
    const approveApi = fakeAdminEndpoint('PUT', '/apps/installations/installation-1/', () => {
      set({
        installation: newer,
        preview: pendingPreview(newer, {
          manifest: manifest({ name: 'Podcast Studio' }),
          digest: 'digest-3',
        }),
      });
      // A review Ghost sends with the refusal isn't shown: the new session's is.
      const sent = pendingPreview(newer, { manifest: manifest({ name: 'Podcasts FM' }) });
      return apiError(409, 'The installation changed.', 'APP_INSTALLATION_CHANGED', sent);
    });

    await renderAdminApp(APP_ROUTE, { labs });
    await appsScreen.approveChangesButton().click();

    await expect
      .element(appsScreen.changes())
      .toMatchTextContent('NameWas: PodcastNow: Podcast Studio');
    await expect.element(appsScreen.notice()).toMatchTextContent('has changed since you opened it');
    expect(sessionsApi.requests).toHaveLength(2);

    await appsScreen.approveChangesButton().click();

    await expect.poll(() => approveApi.requests.length).toBe(2);
    expect(approveApi.requests[1].body).toEqual({
      app_installations: [{ manifest_url: MANIFEST_URL, digest: 'digest-3', revision: 2 }],
    });
  });

  it('stops saying the app changed once the publisher reopens the review', async () => {
    const suspended = installation({ status: 'suspended', revision: 1 });
    const { set } = await fakeAppPage(suspended);
    const newer = installation({ status: 'suspended', revision: 2 });
    fakeAdminEndpoint('PUT', '/apps/installations/installation-1/', () => {
      set({
        installation: newer,
        preview: pendingPreview(newer, { manifest: manifest({ name: 'Podcast Studio' }) }),
      });
      return apiError(409, 'The installation changed.', 'APP_INSTALLATION_CHANGED');
    });

    await renderAdminApp(APP_ROUTE, { labs });
    await appsScreen.approveChangesButton().click();
    await expect.element(appsScreen.notice()).toBeVisible();
    await appsScreen.cancelButton().click();
    await appsScreen.reviewChangesButton().click();

    await expect
      .element(appsScreen.changes())
      .toMatchTextContent('NameWas: PodcastNow: Podcast Studio');
    await expect.element(appsScreen.notice()).not.toBeInTheDocument();
  });

  it('says the app isn’t installed when it was uninstalled while its review was open', async () => {
    const suspended = installation({ status: 'suspended', revision: 1 });
    const { sessionsApi } = await fakeAppPage(suspended);
    fakeAdminEndpoint('PUT', '/apps/installations/installation-1/', () => {
      sessionsApi.set(apiError(404, 'This app is not installed.', 'APP_NOT_INSTALLED'));
      return apiError(409, 'This app has been uninstalled.', 'APP_INSTALLATION_UNINSTALLED');
    });

    await renderAdminApp(APP_ROUTE, { labs });
    await appsScreen.approveChangesButton().click();

    await expect.element(page.getByText('This app isn’t installed')).toBeVisible();
    await expect.element(appsScreen.installDialog()).not.toBeInTheDocument();
  });

  it('still says the app changed when the session after an outdated review had to be tried again', async () => {
    const suspended = installation({ status: 'suspended', revision: 1 });
    const { sessionsApi, set } = await fakeAppPage(suspended);
    fakeAdminEndpoint('PUT', '/apps/installations/installation-1/', () => {
      sessionsApi.set(
        apiError(409, 'Could not load the app’s manifest.', 'APP_MANIFEST_UNREACHABLE'),
      );
      return apiError(409, 'The installation changed.', 'APP_INSTALLATION_CHANGED');
    });

    await renderAdminApp(APP_ROUTE, { labs });
    await appsScreen.approveChangesButton().click();
    await expect.element(page.getByTestId('app-refresh-failed')).toBeVisible();
    const newer = installation({ status: 'suspended', revision: 2 });
    set({
      installation: newer,
      preview: pendingPreview(newer, { manifest: manifest({ name: 'Podcast Studio' }) }),
    });
    await page.getByRole('button', { name: 'Try again' }).click();

    await expect.element(appsScreen.notice()).toMatchTextContent('has changed since you opened it');
  });

  it('keeps the review open until Ghost has answered its approval', async () => {
    const suspended = installation({ status: 'suspended', revision: 1 });
    const { set } = await fakeAppPage(suspended);
    const approved = installation({ manifest: manifest({ name: 'Podcasts' }), revision: 2 });
    let finishApproval!: () => void;
    const answered = new Promise<void>((resolve) => {
      finishApproval = resolve;
    });
    const approveApi = fakeAdminEndpoint('PUT', '/apps/installations/installation-1/', async () => {
      await answered;
      set(approved);
      return { app_installations: [approved] };
    });

    await renderAdminApp(APP_ROUTE, { labs });
    await appsScreen.approveChangesButton().click();
    await expect.poll(() => approveApi.requests.length).toBe(1);

    await expect.element(appsScreen.cancelButton()).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    await expect.element(appsScreen.installDialog()).toBeVisible();
    finishApproval();

    await expect.element(appsScreen.frame()).toBeVisible();
  });

  it('says it couldn’t approve the changes when approving fails, and tries again', async () => {
    const suspended = installation({ status: 'suspended', revision: 1 });
    const { sessionsApi, set } = await fakeAppPage(suspended);
    const approved = installation({ manifest: manifest({ name: 'Podcasts' }), revision: 2 });
    let attempts = 0;
    const approveApi = fakeAdminEndpoint('PUT', '/apps/installations/installation-1/', () => {
      attempts += 1;
      if (attempts === 1) {
        return apiError(500, 'Something went wrong.');
      }
      set(approved);
      return { app_installations: [approved] };
    });

    await renderAdminApp(APP_ROUTE, { labs });
    await appsScreen.approveChangesButton().click();

    await expect
      .element(appsScreen.installDialog())
      .toMatchTextContent('Couldn’t approve the changes');
    await appsScreen.tryAgainButton().click();

    await expect.element(appsScreen.frame()).toBeVisible();
    expect(approveApi.requests).toHaveLength(2);
    expect(approveApi.requests[1].body).toEqual(approveApi.requests[0].body);
    expect(sessionsApi.requests).toHaveLength(2);
  });

  it('says the app isn’t installed when it was uninstalled or never installed', async () => {
    const id = 'abcdefabcdefabcdefabcdef';
    fakeSessionStart(id, apiError(404, 'This app is not installed.', 'APP_NOT_INSTALLED'));

    await renderAdminApp(`/apps/${id}`, { labs });

    await expect.element(appsScreen.notInstalled()).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Go to Apps' })).toBeVisible();
  });

  it('says an app is unavailable when Ghost can’t use its manifest, and opens it once it can', async () => {
    fakeInstallations([installation()]);
    const { sessionsApi } = await fakeAppPage(installation());
    sessionsApi.set(
      apiError(409, 'Could not load the app’s manifest.', 'APP_MANIFEST_UNREACHABLE'),
    );

    await renderAdminApp(APP_ROUTE, { labs });

    await expect
      .element(appsScreen.unavailable())
      .toMatchTextContent('Podcast isn’t available right now');
    await expect.element(appsScreen.unavailable()).toMatchTextContent('podcast.example.com');
    await expect.element(appsScreen.unavailable()).toMatchTextContent('APP_MANIFEST_UNREACHABLE');
    await expect.element(appsScreen.frame()).not.toBeInTheDocument();

    sessionsApi.set(installation());
    await page.getByRole('button', { name: 'Try again' }).click();

    await expect.element(appsScreen.frame()).toBeVisible();
    expect(sessionsApi.requests).toHaveLength(2);
  });

  it('says an app needs a newer Ghost when it does, naming both versions', async () => {
    fakeInstallations([installation()]);
    const { sessionsApi } = await fakeAppPage(installation());
    sessionsApi.set(
      new Response(
        JSON.stringify({
          errors: [
            {
              type: 'ConflictError',
              code: 'APP_GHOST_TOO_OLD',
              message: 'This app needs Ghost 7.4 or later.',
              context: 'This site runs Ghost 7.3.',
            },
          ],
        }),
        { status: 409, headers: { 'content-type': 'application/json' } },
      ),
    );

    await renderAdminApp(APP_ROUTE, { labs });

    await expect
      .element(appsScreen.unavailable())
      .toMatchTextContent('Podcast needs a newer version of Ghost');
    await expect
      .element(appsScreen.unavailable())
      .toMatchTextContent('This app needs Ghost 7.4 or later. This site runs Ghost 7.3.');
    await expect
      .element(appsScreen.unavailable())
      .toMatchTextContent('It can’t open until Ghost is updated.');
    await expect.element(page.getByText('Contact support')).not.toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'Back to Apps' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('says apps need the new auth engine on a site that doesn’t run it, with no Try again', async () => {
    fakeInstallations([installation()]);
    const { sessionsApi } = await fakeAppPage(installation());
    sessionsApi.set(
      apiError(409, 'Apps need Ghost’s new auth engine.', 'APP_AUTH_ENGINE_UNSUPPORTED'),
    );

    await renderAdminApp(APP_ROUTE, { labs });

    await expect
      .element(page.getByTestId('app-needs-new-auth-engine'))
      .toMatchTextContent('Apps need Ghost’s new auth engine');
    await expect.element(appsScreen.frame()).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('says apps open after a restart when the apps flag was turned on since Ghost started', async () => {
    fakeInstallations([installation()]);
    const { sessionsApi } = await fakeAppPage(installation());
    sessionsApi.set(
      apiError(409, 'Apps can’t open until Ghost restarts.', 'APP_TOKENS_UNAVAILABLE'),
    );

    await renderAdminApp(APP_ROUTE, { labs });

    await expect
      .element(page.getByTestId('apps-need-restart'))
      .toMatchTextContent('they open once Ghost restarts');
    await expect.element(appsScreen.frame()).not.toBeInTheDocument();

    sessionsApi.set(installation());
    await page.getByRole('button', { name: 'Try again' }).click();

    await expect.element(appsScreen.frame()).toBeVisible();
  });

  it('says apps are turned off when Ghost turns the session away for that, with no Try again', async () => {
    fakeInstallations([installation()]);
    const { sessionsApi } = await fakeAppPage(installation());
    let appsOn = true;
    sessionsApi.setAnswer(() => {
      // Turned off elsewhere since Admin loaded its config
      appsOn = false;
      return appsTurnedOff();
    });

    await renderAdminApp(APP_ROUTE, {
      boot: {
        browseConfig: { response: () => configResponse({ labs: { ...labs, apps: appsOn } }) },
      },
    });

    await expect
      .element(page.getByTestId('apps-turned-off'))
      .toMatchTextContent('Apps are turned off on this site');
    await expect.element(appsScreen.notInstalled()).not.toBeInTheDocument();
    await expect.element(appsScreen.frame()).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('says an app couldn’t load, not that apps are off, when Ghost turns its session away with the config showing them on', async () => {
    fakeInstallations([installation()]);
    const { sessionsApi } = await fakeAppPage(installation());
    sessionsApi.set(appsTurnedOff());

    await renderAdminApp(APP_ROUTE, { labs });

    await expect.element(page.getByText('Couldn’t load this app. Please try again.')).toBeVisible();
    await expect.element(page.getByTestId('apps-turned-off')).not.toBeInTheDocument();
    await expect.element(appsScreen.notInstalled()).not.toBeInTheDocument();
  });

  it('says the staff user doesn’t have access to apps when their role can’t read installations', async () => {
    fakeInstallations([installation()]);
    const { sessionsApi } = await fakeAppPage(installation());
    sessionsApi.set(roleDenied());

    await renderAdminApp(APP_ROUTE, { labs });

    await expect.element(page.getByTestId('apps-access-denied')).toBeVisible();
  });

  it('says the staff user doesn’t have access to apps when Ghost refuses them a session', async () => {
    fakeInstallations([installation()]);
    const { sessionsApi } = await fakeAppPage(installation());
    sessionsApi.set(
      apiError(
        403,
        'Apps open only in a signed-in Administrator’s or Owner’s session.',
        'APP_STAFF_SESSION_REQUIRED',
      ),
    );

    await renderAdminApp(APP_ROUTE, { labs });

    await expect
      .element(page.getByTestId('apps-access-denied'))
      .toMatchTextContent('You don’t have access to apps');
    await expect.element(page.getByText('Couldn’t load this app')).not.toBeInTheDocument();
    await expect.element(appsScreen.frame()).not.toBeInTheDocument();
  });

  // Uninstalling and installing it again from a link is how another developer's key gets pinned.
  it('says Ghost couldn’t confirm it’s the app installed, sending the publisher to its developer', async () => {
    fakeInstallations([installation()]);
    const { sessionsApi } = await fakeAppPage(installation());
    sessionsApi.set(
      apiError(409, 'This app doesn’t come from the same developer.', 'APP_IDENTITY_MISMATCH'),
    );

    await renderAdminApp(APP_ROUTE, { labs });

    await expect
      .element(appsScreen.unavailable())
      .toMatchTextContent('Ghost couldn’t confirm this is Podcast');
    await expect.element(appsScreen.unavailable()).toMatchTextContent('Contact its developer');
    await expect.element(appsScreen.unavailable()).toMatchTextContent('APP_IDENTITY_MISMATCH');
    await expect.element(appsScreen.frame()).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Uninstall' })).not.toBeInTheDocument();
    // The developer's link may be on the very origin Ghost couldn't confirm.
    await expect
      .element(appsScreen.unavailable().getByRole('link', { name: 'Back to Apps' }))
      .toBeVisible();
    await expect
      .element(appsScreen.unavailable().getByRole('link', { name: 'Contact support' }))
      .not.toBeInTheDocument();

    sessionsApi.set(installation());
    await page.getByRole('button', { name: 'Try again' }).click();

    await expect.element(appsScreen.frame()).toBeVisible();
  });

  it('marks a development build in the list and its details, as its signed manifest says', async () => {
    const development = installation({ manifest: manifest({ development: true }) });
    fakeInstallations([development]);
    await fakeAppPage(development);

    await renderAdminApp('/apps', { labs });

    await expect.element(appsScreen.row('Podcast')).toMatchTextContent('Development');
    await appsScreen.rowActions('Podcast').click();
    await appsScreen.detailsMenuItem().click();
    await expect.element(appsScreen.details()).toMatchTextContent('Development');
  });

  it('doesn’t mark an app that isn’t a development build', async () => {
    fakeInstallations([installation()]);

    await renderAdminApp('/apps', { labs });

    await expect.element(appsScreen.row('Podcast')).toBeVisible();
    await expect.element(appsScreen.row('Podcast')).not.toMatchTextContent('Development');
  });

  describe('app page footer', () => {
    /** The space between the nav and the footer, and how far the space after it differs. */
    const footerSpace = (nav: Element) => {
      const [n, f] = [
        nav.getBoundingClientRect(),
        appsScreen.footer().element().getBoundingClientRect(),
      ];
      const start = f.left - n.right;
      return { start, skew: Math.round(start - (window.innerWidth - f.right)) };
    };

    it('names the app and links its developer for support, under every app', async () => {
      await fakeAppPage(installation());

      await renderAdminApp(APP_ROUTE, { labs });

      await expect.element(appsScreen.frame()).toBeVisible();
      await expect.element(appsScreen.footer()).toMatchTextContent('Podcast by Example Audio');
      await expect.element(appsScreen.footer()).not.toMatchTextContent('Contact support');
      const developer = appsScreen.footer().getByRole('link', { name: 'Example Audio' });
      await expect.element(developer).toHaveAttribute('href', 'https://example.com/');
      await expect.element(developer).toHaveAttribute('target', '_blank');
      await expect.element(appsScreen.footerDevelopmentBadge()).not.toBeInTheDocument();
      await expect.element(appsScreen.footer()).not.toHaveAttribute('data-development');
    });

    it('marks a development build in its footer, over the bottom of the frame', async () => {
      const development = installation({ manifest: manifest({ development: true }) });
      await fakeAppPage(development);

      await renderAdminApp(APP_ROUTE, { labs });

      await expect.element(appsScreen.frame()).toBeVisible();
      await expect.element(appsScreen.footerDevelopmentBadge()).toMatchTextContent('Development');
      await expect.element(appsScreen.footer()).toHaveAttribute('data-development');
      const frame = appsScreen.frame().element().getBoundingClientRect();
      const footer = appsScreen.footer().element().getBoundingClientRect();
      expect(Math.round(footer.bottom)).toBe(Math.round(frame.bottom));
    });

    it('tells the app how far the footer reaches over its page', async () => {
      await fakeAppPage(installation());

      await renderAdminApp(APP_ROUTE, { labs });

      await expect.element(appsScreen.frame()).toBeVisible();
      const footer = appsScreen.footer().element().getBoundingClientRect();
      await expect
        .poll(async () => (await appState()).safeArea)
        .toEqual({
          top: '0px',
          right: '0px',
          bottom: `${Math.round(footer.height)}px`,
          left: '0px',
        });
    });

    it('runs the app’s page beneath Admin 7’s nav, which it keeps out of the safe area', async () => {
      allowUnhandledRequests();
      await fakeAppPage(installation());

      await renderAdminApp(APP_ROUTE, { labs: { ...labs, admin7Design: true } });

      await expect.element(appsScreen.frame()).toBeVisible();
      await expect.poll(sidebarScreen.floatingState).toBe('pinned');
      const nav = document.querySelector('[data-slot=floating-sidebar]')!;
      const frame = appsScreen.frame().element();
      const footer = appsScreen.footer().element();
      const left = async () => parseFloat((await appState()).safeArea.left);
      const pageStart = () =>
        Math.round(footer.getBoundingClientRect().left - frame.getBoundingClientRect().left);

      expect(frame.getBoundingClientRect().left).toBeLessThan(nav.getBoundingClientRect().right);
      await expect.poll(async () => [await left(), pageStart()]).toSatisfy(([a, b]) => a === b);
      expect(frame.getBoundingClientRect().left + (await left())).toBeGreaterThanOrEqual(
        nav.getBoundingClientRect().right,
      );
      const pinned = await left();

      // Unpinned, the nav's circle reaches further in than Admin's padding beside it.
      const frameLeft = frame.getBoundingClientRect().left;
      await userEvent.keyboard('{Control>}b{/Control}');
      await expect.poll(sidebarScreen.floatingState).not.toBe('pinned');
      await expect.poll(left).toBeLessThan(pinned);
      const circle = document.querySelector('[data-slot=floating-sidebar]')!;
      await expect
        .poll(async () => frameLeft + (await left()) - circle.getBoundingClientRect().right)
        .toBeGreaterThanOrEqual(0);
      expect(frame.getBoundingClientRect().left).toBeCloseTo(frameLeft, 0);
      // Admin keeps its own pages clear of the circle on both sides.
      expect((await appState()).safeArea.right).toBe(`${await left()}px`);
    });

    it('keeps the safe area as the docked side panel widens over the page, which keeps its layout', async () => {
      await page.viewport(1600, 800);
      onTestFinished(() => page.viewport(1280, 720));
      await fakeAppPage(installation());
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      const help = document.createElement('iframe');
      help.srcdoc = '<p>Help</p>';
      const panel = window.ghost!.sidePanel.open(help, { size: 'default' });
      const panelLeft = () =>
        Math.round(document.querySelector('[data-side-panel]')!.getBoundingClientRect().left);
      await expect.poll(() => panelLeft()).toBeLessThan(1600 - 100);
      await new Promise((resolve) => {
        setTimeout(resolve, 700);
      });
      const before = (await appState()).safeArea;

      panel?.setSize('full');

      // Sampled on every poll until the panel stops widening.
      const seen = new Set<string>();
      let last: number | undefined;
      await expect
        .poll(async () => {
          seen.add(JSON.stringify((await appState()).safeArea));
          const [previous, now] = [last, panelLeft()];
          last = now;
          return previous === now && now < 800;
        })
        .toBe(true);
      expect([...seen]).toEqual([JSON.stringify(before)]);
      expect(appsScreen.frame().element().getBoundingClientRect().right).toBeGreaterThan(
        panelLeft(),
      );
    });

    for (const pinned of [true, false]) {
      it(`centres the safe area where Admin centres its own pages, beside Admin 7’s ${pinned ? 'pinned' : 'unpinned'} nav`, async () => {
        allowUnhandledRequests();
        fakeInstallations([installation()]);
        await fakeAppPage(installation());
        const me = currentUserResponse();
        me.users[0].accessibility = JSON.stringify({
          navigation: {
            expanded: { posts: true, members: true },
            menu: { visible: true, mode: pinned ? 'full' : 'compact' },
          },
        });
        await renderAdminApp('/apps', {
          labs: { ...labs, admin7Design: true },
          boot: { browseMe: { response: me } },
        });
        await expect.element(appsScreen.row('Podcast')).toBeVisible();
        await expect.poll(sidebarScreen.floatingState).toBe(pinned ? 'pinned' : 'closed');
        const listPage = document.querySelector<HTMLElement>('[data-list-page=list-page]')!;
        const box = listPage.getBoundingClientRect();
        const style = getComputedStyle(listPage);
        const adminMiddle =
          (box.left + parseFloat(style.paddingLeft) + box.right - parseFloat(style.paddingRight)) /
          2;

        await appsScreen.row('Podcast').getByText('Publish episodes and embed players.').click();

        await expect.element(appsScreen.frame()).toBeVisible();
        await expect
          .poll(async () => {
            const { safeArea } = await appState();
            const frame = appsScreen.frame().element().getBoundingClientRect();
            const middle =
              (frame.left + parseFloat(safeArea.left) + frame.right - parseFloat(safeArea.right)) /
              2;
            return Math.abs(middle - adminMiddle);
          })
          .toBeLessThanOrEqual(1);
      });
    }

    it('keeps hovering below Admin 7’s unpinned nav opening it, over the app’s page', async () => {
      allowUnhandledRequests();
      await fakeAppPage(installation());
      const me = currentUserResponse();
      me.users[0].accessibility = JSON.stringify({
        navigation: {
          expanded: { posts: true, members: true },
          menu: { visible: true, mode: 'compact' },
        },
      });
      await renderAdminApp(APP_ROUTE, {
        labs: { ...labs, admin7Design: true },
        boot: { browseMe: { response: me } },
      });
      await expect.element(appsScreen.frame()).toBeVisible();
      await expect.poll(sidebarScreen.floatingState).toBe('closed');
      const circle = document
        .querySelector('[data-slot=floating-sidebar]')!
        .getBoundingClientRect();
      const frame = appsScreen.frame().element().getBoundingClientRect();
      const x = circle.left + circle.width / 2;
      const y = circle.bottom + 120;
      expect(frame.left).toBeLessThan(x);
      expect(document.elementFromPoint(x, y)).not.toBe(appsScreen.frame().element());

      const strip = document.elementFromPoint(x, y) as HTMLElement;
      const box = strip.getBoundingClientRect();
      await userEvent.hover(appsScreen.footer());
      await userEvent.hover(page.elementLocator(strip), {
        position: { x: x - box.left, y: y - box.top },
      });
      await expect.poll(sidebarScreen.floatingState).toBe('open');
    });

    it('keeps the footer beside the default nav, with the same space at both ends', async () => {
      await fakeAppPage(installation());

      await renderAdminApp(APP_ROUTE, { labs });

      await expect.element(appsScreen.frame()).toBeVisible();
      const nav = document.querySelector('[data-sidebar=sidebar]')!;
      await expect.poll(() => footerSpace(nav).skew).toBe(0);
      expect(footerSpace(nav).start).toBeGreaterThan(0);
    });

    it('keeps the footer in the safe area beside Admin 7’s unpinned nav', async () => {
      allowUnhandledRequests();
      await fakeAppPage(installation());
      const me = currentUserResponse();
      me.users[0].accessibility = JSON.stringify({
        navigation: {
          expanded: { posts: true, members: true },
          menu: { visible: true, mode: 'compact' },
        },
      });

      await renderAdminApp(APP_ROUTE, {
        labs: { ...labs, admin7Design: true },
        boot: { browseMe: { response: me } },
      });

      await expect.element(appsScreen.frame()).toBeVisible();
      // Admin pads the page evenly beside the unpinned nav, and the frame runs beneath the padding.
      const frame = appsScreen.frame().element();
      const footer = appsScreen.footer().element();
      await expect
        .poll(async () => {
          const [f, a] = [footer.getBoundingClientRect(), frame.getBoundingClientRect()];
          const { safeArea } = await appState();
          return [
            Math.round(f.left - a.left) <= parseFloat(safeArea.left),
            safeArea.right === safeArea.left,
            Math.round(a.right - f.right) > 0,
          ];
        })
        .toEqual([true, true, true]);
    });

    it('keeps the footer beside Admin 7’s pinned nav, with the same space at both ends', async () => {
      // The Admin 7 sidebar owns its request graph (member stats); this is about the footer.
      allowUnhandledRequests();
      await fakeAppPage(installation());

      await renderAdminApp(APP_ROUTE, { labs: { ...labs, admin7Design: true } });

      await expect.element(appsScreen.frame()).toBeVisible();
      await expect
        .poll(() => document.querySelector('[data-slot=floating-sidebar]'))
        .not.toBeNull();
      const nav = document.querySelector('[data-slot=floating-sidebar]')!;
      await expect.poll(() => footerSpace(nav).skew).toBe(0);
      expect(footerSpace(nav).start).toBeGreaterThan(0);
    });

    it('opens an email to the developer when their link is an email address', async () => {
      const emailed = installation({
        manifest: manifest({
          author: { name: 'Example Audio', url: 'mailto:support@example.com' },
        }),
      });
      await fakeAppPage(emailed);

      await renderAdminApp(APP_ROUTE, { labs });

      const developer = appsScreen.footer().getByRole('link', { name: 'Example Audio' });
      await expect.element(developer).toHaveAttribute('href', 'mailto:support@example.com');
      await expect.element(developer).not.toHaveAttribute('target');
    });

    it('offers support in place of the footer when the app isn’t responding', async () => {
      await withReadyTimeout(300, async () => {
        const emailed = installation({
          manifest: manifest({
            author: { name: 'Example Audio', url: 'mailto:support@example.com' },
          }),
        });
        await fakeAppPage(emailed);
        await failAppFrame();

        await renderAdminApp(APP_ROUTE, { labs });

        await expect.element(appsScreen.notResponding()).toBeVisible();
        const support = appsScreen.notResponding().getByRole('link', { name: 'Contact support' });
        await expect.element(support).toHaveAttribute('href', 'mailto:support@example.com');
        await expect.element(support).not.toHaveAttribute('target');
        await expect
          .element(appsScreen.notResponding().getByRole('link', { name: 'Back to Apps' }))
          .not.toBeInTheDocument();
        await expect.element(appsScreen.footer()).not.toBeInTheDocument();
      });
    });

    it('restores the footer and sidebar after cancelling a standalone review', async () => {
      const suspended = installation({ status: 'suspended' });
      await fakeAppPage(suspended);

      await renderAdminApp(APP_ROUTE, { labs });

      await expect.element(appsScreen.approveChangesButton()).toBeVisible();
      await expect.element(appsScreen.footer()).not.toBeInTheDocument();
      await appsScreen.cancelButton().click();
      await expect.element(appsScreen.sidebarLink()).toBeVisible();
      await expect.element(appsScreen.footer()).toMatchTextContent('Podcast by Example Audio');
      // Content taller than the page scrolls above the footer, which stays in view.
      await page.viewport(1280, 360);
      try {
        await expect
          .poll(() => appsScreen.footer().element().getBoundingClientRect().bottom)
          .toBeLessThanOrEqual(window.innerHeight);
        expect(appsScreen.content().element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
          appsScreen.footer().element().getBoundingClientRect().top,
        );
      } finally {
        await page.viewport(1280, 800);
      }
    });

    it('offers support in place of the footer when Ghost can’t use the app’s manifest', async () => {
      fakeInstallations([installation()]);
      fakeSessionStart(
        'installation-1',
        apiError(409, 'Could not load the app’s manifest.', 'APP_MANIFEST_UNREACHABLE'),
      );

      await renderAdminApp(APP_ROUTE, { labs });

      const support = appsScreen.unavailable().getByRole('link', { name: 'Contact support' });
      await expect.element(support).toHaveAttribute('href', 'https://example.com/');
      await expect.element(support).toHaveAttribute('target', '_blank');
      await expect
        .element(appsScreen.unavailable().getByRole('link', { name: 'Back to Apps' }))
        .not.toBeInTheDocument();
      await expect.element(appsScreen.footer()).not.toBeInTheDocument();
    });

    it('sends the publisher back to Apps when it can’t tell which app is unavailable', async () => {
      fakeInstallations([]);
      fakeSessionStart(
        'installation-1',
        apiError(409, 'Could not load the app’s manifest.', 'APP_MANIFEST_UNREACHABLE'),
      );

      await renderAdminApp(APP_ROUTE, { labs });

      await expect
        .element(appsScreen.unavailable().getByRole('link', { name: 'Back to Apps' }))
        .toBeVisible();
      await expect
        .element(appsScreen.unavailable().getByRole('link', { name: 'Contact support' }))
        .not.toBeInTheDocument();
    });

    it('has no footer when there’s no app to name', async () => {
      fakeSessionStart(
        'installation-1',
        apiError(404, 'This app is not installed.', 'APP_NOT_INSTALLED'),
      );

      await renderAdminApp(APP_ROUTE, { labs });

      await expect.element(appsScreen.notInstalled()).toBeVisible();
      await expect.element(appsScreen.footer()).not.toBeInTheDocument();
    });
  });

  it('says an app page address that isn’t an app’s doesn’t exist, rather than offering a retry', async () => {
    fakeSessionStart(
      'missing',
      new Response(
        JSON.stringify({ errors: [{ type: 'ValidationError', message: 'Validation error.' }] }),
        { status: 422, headers: { 'content-type': 'application/json' } },
      ),
    );

    await renderAdminApp('/apps/missing', { labs });

    await expect.element(appsScreen.notInstalled()).toBeVisible();
  });

  it('shows Admin’s own message, not the API’s, when an app page can’t load, and retries', async () => {
    const { sessionsApi } = await fakeAppPage(installation());
    sessionsApi.set(apiError(500, 'Ghost is having a moment.'));

    await renderAdminApp(APP_ROUTE, { labs });

    await expect.element(page.getByText('Couldn’t load this app. Please try again.')).toBeVisible();
    await expect.element(page.getByText('Ghost is having a moment.')).not.toBeInTheDocument();
    await expect.element(appsScreen.frame()).not.toBeInTheDocument();

    sessionsApi.set(installation());
    await page.getByRole('button', { name: 'Retry' }).click();

    await expect.element(appsScreen.frame()).toBeVisible();
    expect(sessionsApi.requests).toHaveLength(2);
  });

  it('keeps the session when the installation changes without ending its sessions, and shows the change around the app', async () => {
    const { sessionsApi, set } = await fakeAppPage(installation());
    await renderAdminApp(APP_ROUTE, { labs });
    await expect.element(appsScreen.frame()).toBeVisible();
    const frame = appsScreen.frame().element();

    set(
      installation({
        revision: 1,
        session_revision: 0,
        manifest: manifest({ name: 'Podcast Studio' }),
      }),
    );
    window.dispatchEvent(new Event('visibilitychange'));
    await expect.element(appsScreen.footer()).toHaveTextContent('Podcast Studio by Example Audio');

    expect(sessionsApi.requests).toHaveLength(1);
    expect(appsScreen.frame().element()).toBe(frame);
    expect(frame.getAttribute('title')).toBe('Podcast Studio');
  });

  it('ends the session when the installation’s session revision increases, and starts a new one', async () => {
    const { sessionsApi, readApi, set } = await fakeAppPage(installation());
    await renderAdminApp(APP_ROUTE, { labs });
    await expect.element(appsScreen.frame()).toBeVisible();
    expect((await appState()).context?.session).toEqual({ revision: 0 });
    expect(readApi.requests).toHaveLength(0);

    // Moved while the publisher was away from the tab. The tab reads it again when they return.
    set(installation({ revision: 1, manifest: manifest({ description: 'Episodes.' }) }));
    // Changed again before the next session starts, so the read the previous session left in the
    // cache shows a lower session revision than the new session's.
    sessionsApi.set(installation({ revision: 2 }));
    window.dispatchEvent(new Event('visibilitychange'));

    await expect.poll(() => sessionsApi.requests.length).toBe(2);
    await expect.element(appsScreen.frame()).toBeVisible();
    await expect.poll(async () => (await appState()).context?.session).toEqual({ revision: 2 });
    // The previous session's read doesn't end the new session, and the new session reads nothing to
    // start.
    expect(sessionsApi.requests).toHaveLength(2);
    expect(readApi.requests).toHaveLength(1);
  });

  it('doesn’t end the session or show the installation when a read is older than the session', async () => {
    // This happens when a read is sent before the session starts and its response arrives after.
    const { sessionsApi, readApi } = await fakeAppPage(installation({ revision: 1 }));
    sessionsApi.set(installation({ revision: 2, manifest: manifest({ name: 'Podcast Studio' }) }));
    const { queryClient } = await renderAdminApp(APP_ROUTE, { labs });
    await expect.element(appsScreen.frame()).toBeVisible();

    window.dispatchEvent(new Event('visibilitychange'));
    await expect.poll(() => readApi.requests.length).toBe(1);
    await expect.poll(() => queryClient.isFetching()).toBe(0);

    expect(sessionsApi.requests).toHaveLength(1);
    expect((await appState()).context?.session).toEqual({ revision: 2 });
    await expect.element(appsScreen.frame()).toBeVisible();
    await expect.element(appsScreen.footer()).toHaveTextContent('Podcast Studio by Example Audio');
    expect(appsScreen.frame().element().getAttribute('title')).toBe('Podcast Studio');
  });

  it('restarts the app in place when its page reloads itself', async () => {
    const { sessionsApi } = await fakeAppPage(installation());
    await renderAdminApp(APP_ROUTE, { labs });
    await expect.element(appsScreen.frame()).toBeVisible();
    const frame = appsScreen.frame().element();
    answer(await callAppFrame(APP_ORIGIN, 'navigate', '/episodes/12'));
    await expect.poll(currentRoute).toBe(`${APP_ROUTE}/episodes/12`);
    expect((await appState()).context?.path).toBe('/admin');

    // The old document's channel is gone with it, and the new document's SDK sends a hello.
    await reloadFrame(APP_ORIGIN);

    // The app starts again in the same frame, at Admin's current route, within the same session.
    await expect.poll(async () => (await appState()).context?.path).toBe('/episodes/12');
    await expect.element(appsScreen.frame()).toBeVisible();
    expect(appsScreen.frame().element()).toBe(frame);
    expect(currentRoute()).toBe(`${APP_ROUTE}/episodes/12`);
    expect(sessionsApi.requests).toHaveLength(1);
  });

  it('starts the document a form in the app loads in place, keeping the form’s result', async () => {
    const { sessionsApi } = await fakeAppPage(installation());
    await renderAdminApp(APP_ROUTE, { labs });
    await expect.element(appsScreen.frame()).toBeVisible();
    const frame = appsScreen.frame().element();
    answer(await callAppFrame(APP_ORIGIN, 'navigate', '/episodes/12'));
    await expect.poll(currentRoute).toBe(`${APP_ROUTE}/episodes/12`);

    // A page rendered by the app's server posts a form, and the response is a new document.
    await postFrameForm(APP_ORIGIN, '/episodes/12/save');

    // The form's response is shown, not a fresh load of the app's page, and Admin follows it.
    await expect.poll(currentRoute).toBe(`${APP_ROUTE}/episodes/12/save`);
    await expect.element(appsScreen.frame()).toBeVisible();
    expect((await appState()).address).toBe('/episodes/12/save');
    expect(appsScreen.frame().element()).toBe(frame);
    expect(sessionsApi.requests).toHaveLength(1);
  });

  it('notifies the app when Admin’s theme changes', async () => {
    await fakeAppPage(installation());
    await renderAdminApp(APP_ROUTE, { labs });
    await expect.element(appsScreen.frame()).toBeVisible();
    const accentColor = settingsResponse().settings.find(
      (setting) => setting.key === 'accent_color',
    )?.value;
    expect((await appState()).theme).toEqual({ mode: 'light', accent_color: accentColor });

    await sidebarScreen.selectAppearance('dark');

    const dark = { mode: 'dark', accent_color: accentColor };
    await expect
      .poll(async () => (await appState()).received)
      .toEqual([{ call: 'themeChanged', value: dark }]);
    expect((await appState()).theme).toEqual(dark);
  });

  describe('the app’s title', () => {
    it('shows the app page’s title as the document title while open, and restores Admin’s after', async () => {
      fakeInstallations([installation()]);
      await fakeAppPage(installation());
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      await expect.poll(() => document.title).toBe('Podcast app · Podcast');
      await callAppFrame(APP_ORIGIN, 'setTitle', 'Episodes');
      await expect.poll(() => document.title).toBe('Episodes · Podcast');

      await appsScreen.sidebarLink().click();

      await expect(appsScreen.rows()).toHaveCount(1);
      await expect
        .poll(() => document.title)
        .toBe(`Ghost Admin - ${String(siteResponse().site.title)}`);
    });
  });

  describe('the app’s route', () => {
    // The index of Admin's current history entry, as React Router numbers them.
    const historyIndex = () => (window.history.state as { idx?: number } | null)?.idx ?? 0;
    const frameAddress = async () => (await appState()).address;
    /** The frame's address once its document has connected; a path sent before then is lost. */
    const startedFrameAddress = async () => {
      const { address, path } = await appState();
      return path === address ? address : `${address} (not started)`;
    };

    it('follows the app’s own route in Admin’s URL, without reloading the app', async () => {
      await fakeAppPage(installation());
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      const start = historyIndex();

      answer(await callAppFrame(APP_ORIGIN, 'navigate', '/episodes/12'));
      await expect.poll(currentRoute).toBe(`${APP_ROUTE}/episodes/12`);
      // A router's redirect replaces Admin's entry rather than adding one.
      answer(await callAppFrame(APP_ORIGIN, 'redirect', '/episodes/13'));
      await expect.poll(currentRoute).toBe(`${APP_ROUTE}/episodes/13`);

      expect(historyIndex()).toBe(start + 1);
      // It's still the page that started at the app's entry route, and it isn't sent any path it
      // reported itself.
      const { context, path, received } = await appState();
      expect(context?.path).toBe('/admin');
      expect(path).toBe('/episodes/13');
      expect(received).toEqual([]);
      await expect.element(appsScreen.frame()).toHaveAttribute('src', APP_PAGE_URL);
    });

    // Admin owns the history: each of the app's moves is one entry in Admin's, and the frame
    // keeps a single one. Each of these steps through the app with back and forward, leaves it,
    // and comes back to where it was.
    for (const multiPage of [false, true]) {
      it(`steps back and forward through ${multiPage ? 'a multi-page' : 'a single-page'} app, leaves it and comes back`, async () => {
        fakeInstallations([installation()]);
        await fakeAppPage(installation(), { flags: { multiPage } });
        await renderAdminApp('/apps', { labs });
        await appsScreen.row('Podcast').getByText('Publish episodes and embed players.').click();
        await expect.poll(currentRoute).toBe(APP_ROUTE);
        await expect.element(appsScreen.frame()).toBeVisible();
        const move = (path: string) =>
          multiPage
            ? callAppFrame(APP_ORIGIN, 'followLink', path)
            : callAppFrame(APP_ORIGIN, 'navigate', path);

        answer(await move('/episodes'));
        await expect.poll(currentRoute).toBe(`${APP_ROUTE}/episodes`);
        await expect.poll(startedFrameAddress).toBe('/episodes');
        answer(await move('/episodes/12'));
        await expect.poll(currentRoute).toBe(`${APP_ROUTE}/episodes/12`);
        await expect.poll(startedFrameAddress).toBe('/episodes/12');

        window.history.back();
        await expect.poll(currentRoute).toBe(`${APP_ROUTE}/episodes`);
        await expect.poll(startedFrameAddress).toBe('/episodes');
        window.history.back();
        await expect.poll(currentRoute).toBe(APP_ROUTE);
        await expect.poll(startedFrameAddress).toBe('/admin');
        window.history.forward();
        await expect.poll(currentRoute).toBe(`${APP_ROUTE}/episodes`);
        await expect.poll(startedFrameAddress).toBe('/episodes');

        // The publisher leaves for the Apps list, then comes back with back.
        await sidebarScreen.navLink('Apps').click();
        await expect.poll(currentRoute).toBe('/apps');
        // Admin's URL changes before the list renders, and back before then keeps the old frame.
        await expect.element(appsScreen.frame()).not.toBeInTheDocument();
        window.history.back();
        await expect.poll(currentRoute).toBe(`${APP_ROUTE}/episodes`);
        await expect.element(appsScreen.frame()).toBeVisible();
        // The page opens where the publisher was, with no steps of the frame's own to go through.
        await expect.poll(startedFrameAddress).toBe('/episodes');
        window.history.back();
        await expect.poll(currentRoute).toBe(APP_ROUTE);
        await expect.poll(startedFrameAddress).toBe('/admin');
        window.history.back();
        await expect.poll(currentRoute).toBe('/apps');
      });
    }

    it('stays where the publisher went while a multi-page app’s new page is still connecting', async () => {
      fakeInstallations([installation()]);
      await fakeAppPage(installation(), { flags: { multiPage: true, connectDelayMs: 1000 } });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      /** Whether the frame holds a document at `address` that hasn't connected yet. */
      const loadingAt = async (address: string) => {
        const { path } = await appState();
        return path === undefined && (await frameAddress()) === address;
      };
      answer(await callAppFrame(APP_ORIGIN, 'followLink', '/episodes'));
      await expect.poll(() => loadingAt('/episodes')).toBe(true);
      expect(currentRoute()).toBe(`${APP_ROUTE}/episodes`);

      // Not Back, which in Chromium moves the frame along with Admin's history entry by itself.
      await appsScreen.sidebarApp('Podcast').click();
      expect(await loadingAt('/episodes')).toBe(true);

      await expect.poll(currentRoute).toBe(APP_ROUTE);
      await expect.poll(startedFrameAddress).toBe('/admin');
      expect(currentRoute()).toBe(APP_ROUTE);
    });

    it('moves the app when Admin moves itself, and back undoes it', async () => {
      fakeInstallations([installation()]);
      await fakeAppPage(installation());
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      answer(await callAppFrame(APP_ORIGIN, 'navigate', '/episodes/12'));
      await expect.poll(currentRoute).toBe(`${APP_ROUTE}/episodes/12`);

      // The publisher opens the app from the sidebar, so Admin itself goes to the app's entry.
      await appsScreen.sidebarApp('Podcast').click();
      await expect.poll(currentRoute).toBe(APP_ROUTE);
      await expect
        .poll(async () => (await appState()).received)
        .toEqual([{ call: 'pathChanged', value: '/admin' }]);
      expect(await frameAddress()).toBe('/admin');

      window.history.back();
      await expect.poll(currentRoute).toBe(`${APP_ROUTE}/episodes/12`);
      await expect.poll(frameAddress).toBe('/episodes/12');
      window.history.back();
      await expect.poll(currentRoute).toBe(APP_ROUTE);
      await expect.poll(frameAddress).toBe('/admin');
    });

    it('opens the app’s page at the route in Admin’s URL', async () => {
      await fakeAppPage(installation());
      await renderAdminApp(`${APP_ROUTE}/episodes/12?tab=notes`, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      await expect
        .element(appsScreen.frame())
        .toHaveAttribute('src', `${APP_ORIGIN}/episodes/12?tab=notes`);
      expect((await appState()).context?.path).toBe('/episodes/12?tab=notes');
      expect(currentRoute()).toBe(`${APP_ROUTE}/episodes/12?tab=notes`);
    });

    it('follows an app that bounced away and back faster than Admin renders, sending nothing back', async () => {
      await fakeAppPage(installation());
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      // For example, an auth guard's bounce: both moves reach Admin before it has rendered either.
      answer(await callAppFrame(APP_ORIGIN, 'navigate', '/login'));
      answer(await callAppFrame(APP_ORIGIN, 'redirect', '/admin'));
      await expect.poll(currentRoute).toBe(APP_ROUTE);

      // Admin passing through /login isn't sent back to the app, which has already left it.
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 100);
      });
      expect((await appState()).received).toEqual([]);
      expect((await appState()).path).toBe('/admin');
    });

    it('lets the publisher leave the app while the route they chose loads', async () => {
      // The pages list owns its request graph.
      allowUnhandledRequests();
      await fakeAppPage(installation());
      // The Pages route loads slowly, so navigating to it doesn't finish until the spec lets it
      // load.
      const loadPages = await holdModuleLoads('/src/posts/list/pages-route.tsx');
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      await sidebarScreen.navLink('Pages').click();
      // Meanwhile the app navigates and asks to open a place. Neither takes the publisher back to
      // the app.
      answer(await callAppFrame(APP_ORIGIN, 'navigate', '/episodes/12'));
      expect(refusal(await callAppFrame(APP_ORIGIN, 'open', { apps: true }))).toBe(
        'rejected: The publisher is on their way elsewhere in Admin',
      );
      expect(currentRoute()).toBe(APP_ROUTE);
      // The app is sent the path Admin stays on.
      await expect
        .poll(async () => (await appState()).received)
        .toEqual([{ call: 'pathChanged', value: '/admin' }]);

      await loadPages();
      await expect.poll(currentRoute).toBe('/pages');
    });

    it('keeps a `labs` query in the app’s route from setting Admin’s Labs overrides', async () => {
      // An ObjectId, as Ghost generates them, which is how Admin recognises an app's page.
      const id = '6a1b2c3d4e5f60718293a4b5';
      await fakeAppPage(installation({ id }));
      await renderAdminApp(`/apps/${id}`, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      answer(await callAppFrame(APP_ORIGIN, 'navigate', '/?labs=someFlag'));

      await expect.poll(currentRoute).toBe(`/apps/${id}/?labs=someFlag`);
      expect(sessionStorage.getItem('ghost-admin:labs-overrides')).toBeNull();
    });

    it('refuses a route that would leave the app, and stays where it is', async () => {
      // Uses a page without the SDK, which refuses most of these itself, because Admin can't rely
      // on the SDK.
      await fakeAppPage(installation(), { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      for (const path of [
        '//evil.example/',
        'https://evil.example/',
        'episodes',
        // Contained as written, but `//evil.example/` once `.` and `..` are resolved.
        '/.//evil.example/',
        '/a/..//evil.example/',
      ]) {
        expect(refusal(await callHostRaw(APP_ORIGIN, 'pathChanged', path, 'push'))).toMatch(
          /^invalid_path: /,
        );
      }
      expect(refusal(await callHostRaw(APP_ORIGIN, 'pathChanged', '/episodes', 'back'))).toBe(
        'invalid_argument: Expected a move of push or replace',
      );
      // `..` is resolved within the app's own routes, never Admin's.
      await callHostRaw(APP_ORIGIN, 'pathChanged', '/../../settings', 'push');
      await expect.poll(currentRoute).toBe(`${APP_ROUTE}/settings`);
    });

    it('opens the app’s entry page from a link whose route would load another site', async () => {
      await fakeAppPage(installation());
      await renderAdminApp(`${APP_ROUTE}/.//evil.example/p/1234/`, { labs });

      await expect.element(appsScreen.frame()).toBeVisible();
      await expect.element(appsScreen.frame()).toHaveAttribute('src', APP_PAGE_URL);
      expect((await appState()).context?.path).toBe('/admin');
    });
  });

  describe('places the app opens', () => {
    const differentKey = {
      ...manifest().identity_key,
      x: '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo',
    };

    const postId = '6500000000000000000000a1';
    const pageId = '6500000000000000000000a3';
    const memberId = '6500000000000000000000b2';

    // An ObjectId, as Ghost generates them, which is how the editor recognises an app's route.
    for (const postType of ['post', 'page'] as const) {
      it(`opens a ${postType} in the editor, whose back link returns to the app where it was`, async () => {
        const id = '6a1b2c3d4e5f60718293a4b5';
        const resource = postType === 'post' ? 'posts' : 'pages';
        const placeId = postType === 'post' ? postId : pageId;
        fakeEditorChrome();
        fakeAdminEndpoint('GET', new RegExp(`^/${resource}/${placeId}/\\?`), {
          [resource]: [post({ id: placeId })],
        });
        await fakeAppPage(installation({ id }));
        await renderAdminApp(`/apps/${id}`, { labs });
        await expect.element(appsScreen.frame()).toBeVisible();

        // The app asks straight after moving, before Admin has necessarily caught up.
        answer(await callAppFrame(APP_ORIGIN, 'navigate', '/episodes/12?tab=notes'));
        await callAppFrame(
          APP_ORIGIN,
          'open',
          postType === 'post' ? { post: { id: placeId } } : { page: { id: placeId } },
        );

        await expect.poll(currentRoute).toBe(`/editor/${postType}/${placeId}`);
        await editorScreen.appBackLink().click();
        await expect.poll(currentRoute).toBe(`/apps/${id}/episodes/12?tab=notes`);
        await expect.element(appsScreen.frame()).toBeVisible();
        await expect.poll(async () => (await appState()).address).toBe('/episodes/12?tab=notes');
      });
    }

    it('opens a member', async () => {
      // The member's page owns its request graph.
      allowUnhandledRequests();
      await fakeAppPage(installation());
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      await callAppFrame(APP_ORIGIN, 'open', { member: { id: memberId } });

      await expect.poll(currentRoute).toBe(`/members/${memberId}`);
    });

    it('opens the Apps list', async () => {
      fakeInstallations([installation()]);
      await fakeAppPage(installation());
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      // The list is already loaded, so Admin can remove the frame before the call returns to it
      void callAppFrame(APP_ORIGIN, 'open', { apps: true }).catch(() => {});

      await expect.poll(currentRoute).toBe('/apps');
      await expect(appsScreen.rows()).toHaveCount(1);
    });

    const canOpen = async (id: string) =>
      answer(await callHostRaw(APP_ORIGIN, 'canOpen', { app: { id } }));

    it('only confirms same-signer siblings without a grant, even without the SDK', async () => {
      const caller = installation();
      const sibling = installation({
        id: 'sibling',
        app_id: 'org.ghost.sibling',
        manifest: manifest({ backend_key: differentKey }),
      });
      const unrelated = installation({
        id: 'unrelated',
        app_id: 'com.example.unrelated',
        // Same author, origin and backend key as the caller, but a different signer.
        manifest: manifest({ identity_key: differentKey }),
      });
      const installed = fakeInstallations([caller, sibling, unrelated]);
      await fakeAppPage(caller, { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      expect(
        refusal(await callHostRaw(APP_ORIGIN, 'open', { install: { manifest_url: MANIFEST_URL } })),
      ).toMatch(/blocked: .*app:request_install/);
      expect(await canOpen(caller.app_id)).toBeNull();
      expect(await canOpen(unrelated.app_id)).toBeNull();
      expect(await canOpen('com.example.missing')).toBeNull();
      expect(await canOpen(sibling.app_id)).toBe(true);
      installed.set([caller, { ...sibling, status: 'suspended' }, unrelated]);
      expect(await canOpen(sibling.app_id)).toBe(true);
      installed.set([caller, { ...sibling, status: 'uninstalled' }, unrelated]);
      expect(await canOpen(sibling.app_id)).toBeNull();
      expect(refusal(await callHostRaw(APP_ORIGIN, 'browseApps'))).toMatch(/^blocked:/);
      expect(refusal(await callHostRaw(APP_ORIGIN, 'readApp', sibling.app_id))).toMatch(
        /^blocked:/,
      );
      expect(answer(await callHostRaw(APP_ORIGIN, 'readApp', caller.app_id))).toEqual({
        app_id: caller.app_id,
        name: caller.manifest.name,
        icon: caller.manifest.icon,
        status: 'active',
      });
      expect(currentRoute()).toBe(APP_ROUTE);
    });

    it('allows a hidden Marketplace to browse other apps and read its own record', async () => {
      const other = installation({ id: 'other' });
      fakeInstallations([marketplace, other], true);
      await fakeAppPage(marketplace, { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      expect(answer(await callHostRaw(APP_ORIGIN, 'browseApps'))).toEqual([
        {
          app_id: other.app_id,
          name: other.manifest.name,
          icon: other.manifest.icon,
          status: other.status,
        },
      ]);
      expect(answer(await callHostRaw(APP_ORIGIN, 'readApp', marketplace.app_id))).toEqual({
        app_id: marketplace.app_id,
        name: 'Marketplace',
        icon: marketplace.manifest.icon,
        status: 'active',
      });
    });

    it('treats a hidden Marketplace like a missing app when opened by ID', async () => {
      fakeInstallations([marketplace], true);
      await renderAdminApp(`/apps/open/${marketplace.app_id}`, { labs });
      await expect.element(page.getByText('This app isn’t installed')).toBeVisible();
      await expect
        .element(page.getByRole('link', { name: 'View in Marketplace' }))
        .not.toBeInTheDocument();
      await expect.element(page.getByRole('button', { name: 'Ignore' })).toBeVisible();
      await expect.element(appsScreen.frame()).not.toBeInTheDocument();
    });

    it('allows browse without read and returns public fields of current installations only', async () => {
      const caller = installation({ manifest: manifest({ scopes: ['app:browse'] }) });
      const other = installation({
        id: 'private',
        app_id: 'org.ghost.private',
        manifest: manifest({ name: 'Private', identity_key: differentKey }),
        status: 'suspended',
      });
      const removed = installation({ id: 'old', app_id: 'org.ghost.old', status: 'uninstalled' });
      fakeInstallations([caller, other, removed]);
      await fakeAppPage(caller, { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      expect(answer(await callHostRaw(APP_ORIGIN, 'browseApps'))).toEqual([
        {
          app_id: caller.app_id,
          name: caller.manifest.name,
          icon: caller.manifest.icon,
          status: 'active',
        },
        {
          app_id: other.app_id,
          name: other.manifest.name,
          icon: other.manifest.icon,
          status: 'suspended',
        },
      ]);
      expect(refusal(await callHostRaw(APP_ORIGIN, 'readApp', other.app_id))).toMatch(/^blocked:/);
      expect(await canOpen(other.app_id)).toBeNull();
    });

    it('omits unavailable apps even for a caller with both discovery grants', async () => {
      const caller = installation({ manifest: manifest({ scopes: ['app:browse', 'app:read'] }) });
      const privateApp = installation({ id: 'other', app_id: 'org.ghost.other' });
      const hidden = { ...privateApp, provider: { placement: 'network', management: 'hidden' } };
      const omitted = [
        hidden,
        { ...privateApp, status: 'disabled' },
        { ...privateApp, status: 'blocked' },
      ];
      let unavailable = omitted[0];
      fakeAdminEndpoint('GET', '/apps/installations/', () => ({
        app_installations: [caller, unavailable],
      }));
      await fakeAppPage(caller, { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      for (const app of omitted) {
        unavailable = app;
        expect(answer(await callHostRaw(APP_ORIGIN, 'browseApps'))).toHaveLength(1);
        expect(answer(await callHostRaw(APP_ORIGIN, 'readApp', privateApp.app_id))).toBeNull();
        expect(await canOpen(privateApp.app_id)).toBe(false);
      }
    });

    it('opens the native review with the whole URL and leaves approval to the publisher', async () => {
      const url = 'https://other.example.com/ghost-app.json?channel=test&version=2';
      const caller = installation({ manifest: manifest({ scopes: ['app:request_install'] }) });
      fakeInstallations([caller]);
      await fakeAppPage(caller);
      const preview = fakeAdminEndpoint('POST', '/apps/installations/preview/', () => ({
        app_installation_previews: [
          {
            manifest_url: url,
            manifest: manifest({ id: 'com.example.other', name: 'Another app', manifest_url: url }),
            digest: 'digest',
            icon_data_url: null,
            trusted_origins: [],
            installation: null,
          },
        ],
      }));
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      void callAppFrame(APP_ORIGIN, 'navigateAndOpen', '/episodes/12', {
        install: { manifest_url: url },
      }).catch(() => {});

      await expect.element(appsScreen.installDialog()).toMatchTextContent('Another app');
      await expect.element(appsScreen.frame()).not.toBeInTheDocument();
      await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
      expect(preview.requests[0].body).toEqual({
        app_installation_previews: [{ manifest_url: url }],
      });
      await appsScreen.installDialog().getByRole('button', { name: 'Cancel' }).click();
      await expect.poll(currentRoute).toBe(APP_ROUTE + '/episodes/12');
      await expect.element(appsScreen.frame()).toBeVisible();
    });

    it('respects Back within the same app while checking an install request', async () => {
      const caller = installation({ manifest: manifest({ scopes: ['app:request_install'] }) });
      fakeInstallations([caller]);
      await fakeAppPage(caller);
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      answer(await callAppFrame(APP_ORIGIN, 'navigate', '/episodes'));
      await expect.poll(currentRoute).toBe(APP_ROUTE + '/episodes');

      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      const grant = fakeAdminEndpoint('GET', '/apps/installations/', async () => {
        await pending;
        return { app_installations: [caller] };
      });
      const result = callAppFrame(APP_ORIGIN, 'open', { install: { manifest_url: MANIFEST_URL } });
      try {
        await expect.poll(() => grant.requests.length).toBe(1);
        window.history.back();
        await expect.poll(currentRoute).toBe(APP_ROUTE);
      } finally {
        release();
      }
      expect(refusal(await result)).toMatch(/rejected/);
      expect(currentRoute()).toBe(APP_ROUTE);
    });

    it('checks one app across signers and rechecks the caller’s grant on every lookup', async () => {
      const caller = installation({ manifest: manifest({ scopes: ['app:read'] }) });
      const installed = fakeInstallations([caller]);
      const { sessionsApi } = await fakeAppPage(caller, { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      expect(await canOpen('org.ghost.logbook')).toBe(false);
      expect(await canOpen(caller.app_id)).toBe(true);
      for (const place of [
        { apps: true },
        { app: { id: '*' } },
        { app: { id: caller.app_id }, apps: true },
      ]) {
        expect(refusal(await callHostRaw(APP_ORIGIN, 'canOpen', place))).toMatch(
          /^invalid_argument:/,
        );
      }
      const other = installation({
        id: 'another',
        app_id: 'org.ghost.logbook',
        status: 'suspended',
        manifest: manifest({ identity_key: differentKey }),
      });
      installed.set([caller, other]);
      expect(await canOpen(other.app_id)).toBe(true);
      expect(refusal(await callHostRaw(APP_ORIGIN, 'browseApps'))).toMatch(/^blocked:/);
      expect(refusal(await callHostRaw(APP_ORIGIN, 'readApp', '*'))).toMatch(/^invalid_argument:/);
      expect(answer(await callHostRaw(APP_ORIGIN, 'readApp', 'org.ghost.missing'))).toBeNull();
      expect(answer(await callHostRaw(APP_ORIGIN, 'readApp', other.app_id))).toEqual({
        app_id: other.app_id,
        name: other.manifest.name,
        icon: other.manifest.icon,
        status: 'suspended',
      });
      const changed = installation({ session_revision: 1 });
      installed.set([changed, other]);
      sessionsApi.set(changed);
      void canOpen(other.app_id).catch(() => {});
      await expect.poll(() => sessionsApi.requests.length).toBe(2);
      await expect.element(appsScreen.frame()).toBeVisible();
      expect(await canOpen(other.app_id)).toBeNull();
    });

    it('refuses discovery and review when the installation response is malformed', async () => {
      const caller = installation({
        manifest: manifest({ scopes: ['app:read', 'app:request_install'] }),
      });
      const installed = fakeInstallations([caller]);
      await fakeAppPage(caller, { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      installed.set([caller, installation({ id: 'other', app_id: 'not an app ID' })]);
      expect(
        refusal(await callHostRaw(APP_ORIGIN, 'canOpen', { app: { id: caller.app_id } })),
      ).toMatch(/^network_error:/);
      installed.set([
        {
          ...caller,
          manifest: manifest({
            identity_key: { ...caller.manifest.identity_key, x: '' },
          }),
        },
      ]);
      expect(
        refusal(await callHostRaw(APP_ORIGIN, 'open', { install: { manifest_url: MANIFEST_URL } })),
      ).toMatch(/^network_error:/);
      expect(currentRoute()).toBe(APP_ROUTE);
    });

    it('restarts the caller instead of opening a review after its grant changed in another tab', async () => {
      const caller = installation({ manifest: manifest({ scopes: ['app:request_install'] }) });
      const installed = fakeInstallations([caller]);
      const { sessionsApi } = await fakeAppPage(caller);
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      const changed = installation({ session_revision: 1 });
      installed.set([changed]);
      sessionsApi.set(changed);
      void callAppFrame(APP_ORIGIN, 'open', { install: { manifest_url: MANIFEST_URL } }).catch(
        () => {},
      );
      await expect.poll(() => sessionsApi.requests.length).toBe(2);
      expect(currentRoute()).toBe(APP_ROUTE);
      await expect.element(appsScreen.frame()).toBeVisible();
    });

    it('returns to the listing after Open from an already-installed review and Cancel', async () => {
      const caller = installation({ manifest: manifest({ scopes: ['app:request_install'] }) });
      const target = installation({
        id: 'installation-2',
        app_id: 'org.ghost.logbook',
        status: 'suspended',
      });
      fakeInstallations([caller, target]);
      await fakeAppPage(caller);
      fakeSessionStart(target.id, target);
      fakeAdminEndpoint('POST', '/apps/installations/preview/', {
        app_installation_previews: [pendingPreview(target)],
      });
      const listing = APP_ROUTE + '/episodes/12';
      await renderAdminApp(listing, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      void callAppFrame(APP_ORIGIN, 'open', { install: { manifest_url: MANIFEST_URL } }).catch(
        () => {},
      );
      await appsScreen.installDialog().getByRole('button', { name: 'Open' }).click();
      await expect.poll(currentRoute).toBe('/apps/installation-2');
      await expect.element(appsScreen.approveChangesButton()).toBeVisible();
      await appsScreen.cancelButton().click();
      await expect.poll(currentRoute).toBe(listing);
      await expect.element(appsScreen.frame()).toBeVisible();
    });

    it('opens a suspended app by ID without discovery permission and rechecks its session', async () => {
      const target = installation({
        id: 'installation-2',
        app_id: 'org.ghost.logbook',
        status: 'suspended',
      });
      fakeInstallations([installation(), target]);
      await fakeAppPage(installation());
      const session = fakeSessionStart(target.id, target);
      const listing = APP_ROUTE + '/episodes/12';
      await renderAdminApp(listing, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      void callAppFrame(APP_ORIGIN, 'open', { app: { id: target.app_id } }).catch(() => {});

      await expect.poll(currentRoute).toBe('/apps/installation-2');
      await expect.poll(() => session.requests.length).toBe(1);
      await appsScreen.installDialog().getByRole('button', { name: 'Cancel' }).click();
      await expect.poll(currentRoute).toBe(listing);
      await expect.element(appsScreen.frame()).toBeVisible();
    });

    it.each(['before lookup', 'before session start'])(
      'returns to the calling page on Ignore when the linked app disappears %s',
      async (when) => {
        const caller = installation();
        if (when === 'before session start') {
          const target = installation({ id: 'installation-2', app_id: 'org.ghost.missing' });
          fakeInstallations([caller, target]);
          fakeSessionStart(
            target.id,
            apiError(404, 'This app is not installed.', 'APP_NOT_INSTALLED'),
          );
        }
        await fakeAppPage(caller);
        const route = APP_ROUTE + '/episodes/12';
        await renderAdminApp(route, { labs });
        await expect.element(appsScreen.frame()).toBeVisible();
        void callAppFrame(APP_ORIGIN, 'open', { app: { id: 'org.ghost.missing' } }).catch(() => {});

        await expect.element(page.getByText('This app isn’t installed')).toBeVisible();
        if (when === 'before session start') {
          expect(currentRoute()).toBe('/apps/installation-2');
        }
        await expect
          .element(page.getByRole('link', { name: 'Go to Apps' }))
          .not.toBeInTheDocument();
        await page.getByRole('button', { name: 'Ignore' }).click();
        await expect.poll(currentRoute).toBe(route);
        await expect.element(appsScreen.frame()).toBeVisible();
      },
    );

    it('opens nothing that isn’t a place Admin offers', async () => {
      await fakeAppPage(installation(), { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      for (const place of [{ settings: true }, { post: { id: '../settings' } }, '/settings']) {
        expect(refusal(await callHostRaw(APP_ORIGIN, 'open', place))).toMatch(
          /^invalid_argument: /,
        );
      }
      expect(currentRoute()).toBe(APP_ROUTE);
    });
  });

  describe('the app’s overlay', () => {
    const tintClasses = (): string[] =>
      (appsScreen.overlayTint().element() as HTMLElement).className.split(' ');
    const showOverlay = (tint: 'dialog' | 'sheet') =>
      callHostRaw(APP_ORIGIN, 'overlayShown', { tint });

    it('covers Admin with its tint and the overlay frame while the page has a dialog open', async () => {
      await fakeAppPage(installation(), { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      await expect.element(appsScreen.overlayFrame()).not.toBeVisible();

      answer(await showOverlay('sheet'));

      await expect.element(appsScreen.overlayFrame()).toBeVisible();
      await expect.poll(() => tintClasses()).toContain('opacity-100');
      expect(tintClasses()).toContain('bg-black/10');

      answer(await callHostRaw(APP_ORIGIN, 'overlayHidden'));

      await expect.poll(() => tintClasses()).toContain('opacity-0');
      await expect.element(appsScreen.overlayFrame()).not.toBeVisible();
    });

    it('loads the overlay frame at the page’s route, and keeps it there as the app moves', async () => {
      await fakeAppPage(installation());
      await renderAdminApp(`${APP_ROUTE}/episodes/12`, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      await expect
        .element(appsScreen.overlayFrame())
        .toHaveAttribute('src', `${APP_ORIGIN}/episodes/12`);

      answer(await callAppFrame(APP_ORIGIN, 'navigate', '/episodes/13'));

      await expect.poll(() => currentRoute()).toBe(`${APP_ROUTE}/episodes/13`);
      await expect
        .element(appsScreen.overlayFrame())
        .toHaveAttribute('src', `${APP_ORIGIN}/episodes/12`);
    });

    it('leaves the overlay to the page when the publisher presses the tint', async () => {
      // A raw page ignores the press, as a page whose dialog stays open does.
      await fakeAppPage(installation(), { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      answer(await showOverlay('dialog'));
      await expect.element(appsScreen.overlayFrame()).toBeVisible();

      await userEvent.click(appsScreen.overlayTint(), { position: { x: 5, y: 5 } });

      await expect.element(appsScreen.overlayFrame()).toBeVisible();
      expect(tintClasses()).not.toContain('opacity-0');
    });

    describe('shows only the app’s safe area', () => {
      const overlayFrame = () => appsScreen.overlayFrame().element() as HTMLIFrameElement;
      const pressed = (x: number, y: number) => document.elementFromPoint(x, y);
      const tint = () => appsScreen.overlayTint().element();

      it('over the whole window, so the dialog lays out as Admin’s own would', async () => {
        await fakeAppPage(installation(), { kind: 'raw' });
        await renderAdminApp(APP_ROUTE, { labs });
        await expect.element(appsScreen.frame()).toBeVisible();

        answer(await showOverlay('dialog'));

        await expect.element(appsScreen.overlayFrame()).toBeVisible();
        const box = overlayFrame().getBoundingClientRect();
        expect([box.left, box.top, box.width, box.height]).toEqual([
          0,
          0,
          window.innerWidth,
          window.innerHeight,
        ]);
      });

      it('over the app’s page, and none of Admin’s chrome, its footer included', async () => {
        await fakeAppPage(installation(), { kind: 'raw' });
        await renderAdminApp(APP_ROUTE, { labs });
        await expect.element(appsScreen.frame()).toBeVisible();

        answer(await showOverlay('sheet'));

        await expect.element(appsScreen.overlayFrame()).toBeVisible();
        const pageBox = appsScreen.frame().element().getBoundingClientRect();
        const footer = appsScreen.footer().element().getBoundingClientRect();
        const middle = (pageBox.top + footer.top) / 2;
        expect(pressed(pageBox.left + 2, middle)).toBe(overlayFrame());
        expect(pressed(pageBox.right - 2, pageBox.top + 2)).toBe(overlayFrame());
        expect(pressed(pageBox.left + 2, footer.top - 2)).toBe(overlayFrame());
        expect(pressed(pageBox.left - 2, middle)).toBe(tint());
        expect(pressed(pageBox.left + 2, footer.top + 2)).toBe(tint());
      });

      it('clear of Admin 7’s unpinned nav, whose circle reaches past the page’s padding', async () => {
        allowUnhandledRequests();
        await fakeAppPage(installation(), { kind: 'raw' });
        const me = currentUserResponse();
        me.users[0].accessibility = JSON.stringify({
          navigation: {
            expanded: { posts: true, members: true },
            menu: { visible: true, mode: 'compact' },
          },
        });
        await renderAdminApp(APP_ROUTE, {
          labs: { ...labs, admin7Design: true },
          boot: { browseMe: { response: me } },
        });
        await expect.element(appsScreen.frame()).toBeVisible();
        await expect.poll(sidebarScreen.floatingState).toBe('closed');
        const circle = document
          .querySelector('[data-slot=floating-sidebar]')!
          .getBoundingClientRect();

        answer(await showOverlay('sheet'));

        await expect.element(appsScreen.overlayFrame()).toBeVisible();
        const middle = circle.top + circle.height / 2;
        // The circle and the margin beside it where hovering opens the nav, then past them.
        expect(pressed(circle.right - 2, middle)).toBe(tint());
        expect(pressed(circle.right + 12, middle)).toBe(tint());
        expect(pressed(circle.right + 20, middle)).toBe(overlayFrame());

        // The nav opens only for a pointer that comes from elsewhere, so this starts beside it.
        await userEvent.hover(appsScreen.overlayTint(), { position: { x: 5, y: 5 } });
        await userEvent.hover(appsScreen.overlayFrame(), {
          position: { x: circle.right + 60, y: middle },
        });
        await userEvent.hover(appsScreen.overlayTint(), {
          position: { x: circle.left + circle.width / 2, y: circle.bottom + 120 },
        });
        await new Promise((resolve) => {
          setTimeout(resolve, 300);
        });
        expect(sidebarScreen.floatingState()).toBe('closed');
      });

      it('over Admin 7’s unpinned nav while it closes, as Admin’s own sheets cover it', async () => {
        allowUnhandledRequests();
        await fakeAppPage(installation(), { kind: 'raw' });
        const me = currentUserResponse();
        me.users[0].accessibility = JSON.stringify({
          navigation: {
            expanded: { posts: true, members: true },
            menu: { visible: true, mode: 'compact' },
          },
        });
        await renderAdminApp(APP_ROUTE, {
          labs: { ...labs, admin7Design: true },
          boot: { browseMe: { response: me } },
        });
        await expect.element(appsScreen.frame()).toBeVisible();
        await expect.poll(sidebarScreen.floatingState).toBe('closed');
        const circle = document
          .querySelector('[data-slot=floating-sidebar]')!
          .getBoundingClientRect();
        await userEvent.hover(appsScreen.footer());
        await userEvent.hover(appsScreen.frame(), {
          position: { x: 300, y: 300 },
        });
        // The reveal area is below the collapsed nav, not inside its element.
        await userEvent.hover(page.elementLocator(document.documentElement), {
          position: { x: circle.left + circle.width / 2, y: circle.bottom + 120 },
        });
        await expect.poll(sidebarScreen.floatingState).toBe('open');
        await settleTransitions();
        const panel = document
          .querySelector('[data-slot=floating-sidebar]')!
          .getBoundingClientRect();

        answer(await showOverlay('sheet'));

        await expect.element(appsScreen.overlayFrame()).toBeVisible();
        const middle = panel.top + panel.height / 2;
        expect([sidebarScreen.floatingState(), pressed(panel.right - 4, middle)]).toEqual([
          'open',
          overlayFrame(),
        ]);
        expect(pressed(panel.right + 20, middle)).toBe(overlayFrame());
      });

      it('moves the side panel’s window out of its way, also when it opens between dialogs', async () => {
        await fakeAppPage(installation(), { kind: 'raw' });
        await renderAdminApp(APP_ROUTE, { labs });
        await expect.element(appsScreen.frame()).toBeVisible();
        answer(await showOverlay('dialog'));
        await expect.element(appsScreen.overlayFrame()).toBeVisible();
        answer(await callHostRaw(APP_ORIGIN, 'overlayHidden'));
        await expect.element(appsScreen.overlayFrame()).not.toBeVisible();
        const help = document.createElement('iframe');
        help.srcdoc = '<p>Help</p>';
        window.ghost!.sidePanel.open(help, { size: 'default' });
        const window_ = () => document.querySelector('[data-side-panel-layout=window]')!;
        await expect.poll(() => window_().getAttribute('data-side-panel')).toBe('default');
        await new Promise((resolve) => {
          setTimeout(resolve, 400);
        });
        const panel = window_().getBoundingClientRect();

        answer(await showOverlay('dialog'));

        await expect.element(appsScreen.overlayFrame()).toBeVisible();
        expect(getComputedStyle(window_()).visibility).toBe('hidden');
        expect(pressed(panel.left + 4, panel.top + 4)).toBe(overlayFrame());

        answer(await callHostRaw(APP_ORIGIN, 'overlayHidden'));
        await expect.poll(() => getComputedStyle(window_()).visibility).toBe('visible');
      });

      it('moves the side panel’s bar out of its way, which floats beside a docked panel too', async () => {
        onTestFinished(() => page.viewport(1280, 720));
        await fakeAppPage(installation(), { kind: 'raw' });
        await renderAdminApp(APP_ROUTE, { labs });
        await expect.element(appsScreen.frame()).toBeVisible();
        const help = document.createElement('iframe');
        help.srcdoc = '<p>Help</p>';
        const panel = window.ghost!.sidePanel.open(help, { size: 'default' });
        panel?.setSize('minimized');
        const bar = () => document.querySelector('[data-side-panel=minimized]');
        await expect.poll(() => bar()).not.toBeNull();
        await page.viewport(1600, 800);
        await expect.poll(() => bar()?.getAttribute('data-side-panel-layout')).toBe('docked');
        await new Promise((resolve) => {
          setTimeout(resolve, 400);
        });
        const box = bar()!.getBoundingClientRect();

        answer(await showOverlay('dialog'));

        await expect.element(appsScreen.overlayFrame()).toBeVisible();
        expect(getComputedStyle(bar()!).visibility).toBe('hidden');
        expect(pressed(box.left + box.width / 2, box.top + box.height / 2)).not.toBe(bar());
      });

      it('beside the docked side panel at its default width, also when it was expanded', async () => {
        await page.viewport(1600, 800);
        onTestFinished(() => page.viewport(1280, 720));
        await fakeAppPage(installation(), { kind: 'raw' });
        await renderAdminApp(APP_ROUTE, { labs });
        await expect.element(appsScreen.frame()).toBeVisible();
        const help = document.createElement('iframe');
        help.srcdoc = '<p>Help</p>';
        const panel = window.ghost!.sidePanel.open(help, { size: 'default' });
        const docked = () => document.querySelector('[data-side-panel-layout=docked]')!;
        const panelLeft = () => Math.round(docked().getBoundingClientRect().left);
        await expect.poll(() => docked().getAttribute('data-side-panel')).toBe('default');
        await new Promise((resolve) => {
          setTimeout(resolve, 700);
        });
        const defaultLeft = panelLeft();
        panel?.setSize('full');
        await expect.poll(panelLeft).toBeLessThan(defaultLeft - 200);

        answer(await showOverlay('dialog'));

        await expect.element(appsScreen.overlayFrame()).toBeVisible();
        await expect.poll(panelLeft).toBe(defaultLeft);
        const middle = window.innerHeight / 2;
        await expect.poll(() => pressed(defaultLeft - 20, middle)).toBe(overlayFrame());
        expect(pressed(defaultLeft + 20, middle)).toBe(tint());
      });

      it('and takes no presses from the moment it starts to hide', async () => {
        await fakeAppPage(installation(), { kind: 'raw' });
        await renderAdminApp(APP_ROUTE, { labs });
        await expect.element(appsScreen.frame()).toBeVisible();
        answer(await showOverlay('dialog'));
        await expect.element(appsScreen.overlayFrame()).toBeVisible();
        const pageBox = appsScreen.frame().element().getBoundingClientRect();
        const centre = [pageBox.left + pageBox.width / 2, pageBox.top + 100] as const;
        expect(pressed(...centre)).toBe(overlayFrame());

        answer(await callHostRaw(APP_ORIGIN, 'overlayHidden'));

        await expect.poll(() => pressed(...centre)).toBe(appsScreen.frame().element());
        expect(getComputedStyle(overlayFrame()).visibility).toBe('visible');
      });

      it('with the card’s rounded corners, which stay Admin’s', async () => {
        allowUnhandledRequests();
        await fakeAppPage(installation(), { kind: 'raw' });
        await renderAdminApp(APP_ROUTE, { labs: { ...labs, admin7Design: true } });
        await expect.element(appsScreen.frame()).toBeVisible();
        await expect.poll(sidebarScreen.floatingState).toBe('pinned');

        answer(await showOverlay('sheet'));

        await expect.element(appsScreen.overlayFrame()).toBeVisible();
        const card = appsScreen.frame().element().getBoundingClientRect();
        expect(pressed(card.right - 1, card.top + 1)).toBe(tint());
        expect(pressed(card.right - 12, card.top + 12)).toBe(overlayFrame());
      });

      it('beside Admin 7’s pinned nav, which the app’s page runs beneath', async () => {
        allowUnhandledRequests();
        await fakeAppPage(installation(), { kind: 'raw' });
        await renderAdminApp(APP_ROUTE, { labs: { ...labs, admin7Design: true } });
        await expect.element(appsScreen.frame()).toBeVisible();
        await expect.poll(sidebarScreen.floatingState).toBe('pinned');
        const nav = document.querySelector('[data-slot=floating-sidebar]')!.getBoundingClientRect();
        const pageBox = appsScreen.frame().element().getBoundingClientRect();
        expect(pageBox.left).toBeLessThan(nav.right);

        answer(await showOverlay('dialog'));

        await expect.element(appsScreen.overlayFrame()).toBeVisible();
        const footer = appsScreen.footer().element().getBoundingClientRect();
        const middle = (pageBox.top + footer.top) / 2;
        expect(pressed(nav.right - 2, middle)).toBe(tint());
        expect(pressed(footer.left + 2, middle)).toBe(overlayFrame());
        expect(pressed(footer.left + 2, pageBox.top - 2)).toBe(tint());
      });
    });

    it('keeps focus in the overlay frame when the publisher presses the tint', async () => {
      await fakeAppPage(installation(), { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      answer(await showOverlay('dialog'));
      await expect.element(appsScreen.overlayFrame()).toBeVisible();
      const overlayFrame = appsScreen.overlayFrame().element();
      await expect.poll(() => document.activeElement).toBe(overlayFrame);

      await userEvent.click(appsScreen.overlayTint(), { position: { x: 5, y: 5 } });

      expect(document.activeElement).toBe(overlayFrame);
    });

    it('puts focus back in the page frame as the overlay hides', async () => {
      await fakeAppPage(installation(), { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      answer(await showOverlay('dialog'));
      await expect.poll(() => document.activeElement).toBe(appsScreen.overlayFrame().element());

      answer(await callHostRaw(APP_ORIGIN, 'overlayHidden'));

      await expect.poll(() => document.activeElement).toBe(appsScreen.frame().element());
    });

    it('leaves focus that left the overlay where it went as the overlay hides', async () => {
      await fakeAppPage(installation(), { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      answer(await showOverlay('dialog'));
      await expect.poll(() => document.activeElement).toBe(appsScreen.overlayFrame().element());
      const elsewhere = document.createElement('button');
      document.body.append(elsewhere);
      onTestFinished(() => elsewhere.remove());
      elsewhere.focus();

      answer(await callHostRaw(APP_ORIGIN, 'overlayHidden'));

      await expect.element(appsScreen.overlayFrame()).not.toBeVisible();
      expect(document.activeElement).toBe(elsewhere);
    });

    it('keeps Tab and Shift+Tab in the topmost of the page’s nested dialogs', async () => {
      await fakeAppPage(installation());
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      const opened = async () =>
        !(
          'error' in
          (await callAppFrame(APP_ORIGIN, 'openDialogs', [
            ['Outer first', 'Outer last'],
            ['Inner first', 'Inner last'],
          ]))
        );
      // Retried until the overlay has loaded.
      await expect.poll(opened).toBe(true);

      await expect.element(appsScreen.overlayFrame()).toBeVisible();
      const focused = () => callAppFrame(APP_ORIGIN, 'overlayFocus');
      await expect.poll(focused).toBe('Inner first');
      await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
      await expect.poll(focused).toBe('Inner last');
      await userEvent.keyboard('{Tab}');
      await expect.poll(focused).toBe('Inner first');
    });

    it(
      'covers Admin with a dialog the page opens without a press, and moves focus into it',
      { timeout: 30_000 },
      async () => {
        await fakeAppPage(installation());
        await renderAdminApp(APP_ROUTE, { labs });
        await expect.element(appsScreen.frame()).toBeVisible();
        await expect.element(appsScreen.overlayFrame()).toBeInTheDocument();
        const chrome = [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].find((link) =>
          link.checkVisibility(),
        );
        chrome?.focus();
        expect(document.activeElement).toBe(chrome);

        // Past the 5 seconds of activation that calling into the frame gives it and Admin.
        answer(await callAppFrame(APP_ORIGIN, 'openDialogLater', ['First', 'Last'], 7_000));
        // Read in Admin alone until then, as calling into the frame would activate it.
        await expect
          .poll(() => document.activeElement, { timeout: 15_000 })
          .toBe(appsScreen.overlayFrame().element());
        await new Promise((resolve) => {
          setTimeout(resolve, 500);
        });

        expect((await appState()).laterDialog).toEqual({ activation: false, focused: 'First' });
        await expect.element(appsScreen.overlayFrame()).toBeVisible();
        expect(tintClasses()).toContain('opacity-100');
        const focused = () => callAppFrame(APP_ORIGIN, 'overlayFocus');
        expect(await focused()).toBe('First');
        await userEvent.keyboard('{Tab}');
        await expect.poll(focused).toBe('Last');
        await userEvent.keyboard('{Tab}');
        await expect.poll(focused).toBe('First');

        await userEvent.keyboard('{Escape}');

        await expect.element(appsScreen.overlayFrame()).not.toBeVisible();
        await expect.poll(() => document.activeElement).toBe(appsScreen.frame().element());
      },
    );

    it('makes the rest of Admin inert and hidden from assistive technology while the overlay shows', async () => {
      await fakeAppPage(installation(), { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      const admin = [...document.body.children].find((element) =>
        element.contains(appsScreen.frame().element()),
      ) as HTMLElement | undefined;
      const state = () => ({ hidden: admin?.getAttribute('aria-hidden'), inert: admin?.inert });
      expect(state()).toEqual({ hidden: null, inert: false });

      answer(await showOverlay('dialog'));
      await expect.poll(state).toEqual({ hidden: 'true', inert: true });
      expect(appsScreen.overlayFrame().element().closest('[inert]')).toBeNull();

      answer(await callHostRaw(APP_ORIGIN, 'overlayHidden'));
      await expect.poll(state).toEqual({ hidden: null, inert: false });
    });

    it('loads the app’s page again when the overlay frame holds a document on Admin’s origin', async () => {
      await fakeAppPage(installation(), { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.overlayFrame()).toBeInTheDocument();
      const overlayFrame = appsScreen.overlayFrame().element() as HTMLIFrameElement;
      // Until the app's page is in the frame, its navigation there can still win over this one.
      await expect.poll(() => overlayFrame.contentDocument).toBeNull();

      // A `srcdoc` document is on Admin's origin, standing in for one the app navigated to.
      overlayFrame.srcdoc = '<p>Admin’s own</p>';

      await expect.poll(() => overlayFrame.isConnected).toBe(false);
      await expect.element(appsScreen.frame()).toBeVisible();
    });
  });

  describe('the Admin API, on the app’s behalf', () => {
    /** An installation approved to work with posts and pages and add tags, as these calls need. */
    const postsApp = () =>
      installation({
        manifest: manifest({
          scopes: ['post:browse', 'post:read', 'post:add', 'post:edit', 'post:destroy', 'tag:add'],
        }),
      });

    /**
     * Ghost confirming the staff session still works. A refused call can ask before the session's
     * end aborts it, depending on whether the browser reads the response first, as WebKit does.
     */
    const staffSessionWorks = () => fakeAdminEndpoint('GET', '/users/me/', currentUserResponse());

    // What Admin adds to a post request that names no include, for an app without post:read_stats
    const DEFAULT_INCLUDE = 'include=tags%2Cauthors%2Cemail%2Ctiers%2Cnewsletter';

    it('sends an app’s request with Admin’s headers and the app’s own, and returns the response', async () => {
      await fakeAppPage(postsApp());
      // The app named no include, so Admin names the ones it may have.
      const postsApi = fakeAdminEndpoint('GET', `/posts/?limit=5&${DEFAULT_INCLUDE}`, {
        posts: [{ id: 'post-1', title: 'Episode 1' }],
      });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      const result = await callAppFrame(APP_ORIGIN, 'fetch', {
        path: '/posts/?limit=5',
        headers: { 'X-Podcast-Trace': 'abc' },
      });

      const response = answer(result);
      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toContain('application/json');
      expect(JSON.parse(response.body)).toEqual({ posts: [{ id: 'post-1', title: 'Episode 1' }] });
      expect(postsApi.requests).toHaveLength(1);
      const { headers } = postsApi.requests[0];
      expect(headers['app-pragma']).toBe('no-cache');
      expect(headers['x-podcast-trace']).toBe('abc');
      // The session's token, which the app's frame never sees
      expect(headers.authorization).toBe(`Bearer ${SESSION_TOKEN.access_token}`);
    });

    it('renews a token Ghost refused and sends the request again, without reloading the app', async () => {
      const { sessionsApi } = await fakeAppPage(postsApp());
      const renewApi = fakeAdminEndpoint('POST', `/apps/installations/${postsApp().id}/tokens/`, {
        app_tokens: [{ ...SESSION_TOKEN, access_token: 'ghost_app_renewed' }],
      });
      const postsApi = fakeAdminEndpoint('GET', `/posts/?${DEFAULT_INCLUDE}`, ({ headers }) =>
        headers.authorization === 'Bearer ghost_app_renewed'
          ? { posts: [] }
          : apiError(401, 'The app token is invalid or has expired.', 'APP_TOKEN_INVALID'),
      );
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      const frame = appsScreen.frame().element();

      const response = answer(await callAppFrame(APP_ORIGIN, 'fetch', { path: '/posts/' }));

      expect(response.status).toBe(200);
      expect(postsApi.requests).toHaveLength(2);
      expect(renewApi.requests).toHaveLength(1);
      expect(renewApi.requests[0].body).toEqual({
        app_tokens: [{ session_revision: postsApp().session_revision }],
      });
      expect(appsScreen.frame().element()).toBe(frame);
      expect(sessionsApi.requests).toHaveLength(1);
    });

    it('ends the session when Ghost refuses to renew its token', async () => {
      const { sessionsApi } = await fakeAppPage(postsApp());
      fakeAdminEndpoint(
        'POST',
        `/apps/installations/${postsApp().id}/tokens/`,
        apiError(409, 'This app session has ended.', 'APP_SESSION_ENDED'),
      );
      fakeAdminEndpoint(
        'GET',
        `/posts/?${DEFAULT_INCLUDE}`,
        apiError(401, 'The app token is invalid or has expired.', 'APP_TOKEN_INVALID'),
      );
      staffSessionWorks();
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      // The session ends while the call is out, taking the frame with it
      void callAppFrame(APP_ORIGIN, 'fetch', { path: '/posts/' }).catch(() => {});

      // Ended as any session is: Admin starts a new one
      await expect.poll(() => sessionsApi.requests.length).toBe(2);
    });

    it('shows apps are turned off when they were while it was open, renewing nothing more', async () => {
      const { sessionsApi } = await fakeAppPage(postsApp());
      const renewApi = fakeAdminEndpoint(
        'POST',
        `/apps/installations/${postsApp().id}/tokens/`,
        appsTurnedOff(),
      );
      fakeAdminEndpoint(
        'GET',
        `/posts/?${DEFAULT_INCLUDE}`,
        apiError(401, 'Apps are not enabled on this site.', 'APP_TOKEN_INVALID'),
      );
      staffSessionWorks();
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      sessionsApi.set(appsTurnedOff());
      // Turned off elsewhere: Admin still holds the config it loaded with them on
      fakeAdminEndpoint('GET', '/config/', configResponse({ labs: { apps: false } }));

      void callAppFrame(APP_ORIGIN, 'fetch', { path: '/posts/' }).catch(() => {});

      await expect.element(page.getByTestId('apps-turned-off')).toBeVisible();
      expect(renewApi.requests).toHaveLength(1);
      expect(sessionsApi.requests).toHaveLength(2);
    });

    it('says the staff user doesn’t have access to apps once Ghost refuses them while it’s open', async () => {
      const { sessionsApi } = await fakeAppPage(postsApp());
      const staffSessionRequired = apiError(
        403,
        'Apps open only in a signed-in Administrator’s or Owner’s session.',
        'APP_STAFF_SESSION_REQUIRED',
      );
      fakeAdminEndpoint(
        'POST',
        `/apps/installations/${postsApp().id}/tokens/`,
        staffSessionRequired.clone(),
      );
      fakeAdminEndpoint(
        'GET',
        `/posts/?${DEFAULT_INCLUDE}`,
        apiError(401, 'The staff user behind the app token is not active.', 'APP_TOKEN_INVALID'),
      );
      staffSessionWorks();
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();
      sessionsApi.set(staffSessionRequired);

      void callAppFrame(APP_ORIGIN, 'fetch', { path: '/posts/' }).catch(() => {});

      await expect.element(page.getByTestId('apps-access-denied')).toBeVisible();
    });

    it('refuses a request that sets a header only Admin sets, without sending it', async () => {
      // Uses a page without the SDK, which refuses these itself, because Admin can't rely on the
      // SDK.
      await fakeAppPage(postsApp(), { kind: 'raw' });
      // Faked so that a request that got through is recorded, rather than failing as unhandled.
      const postsApi = fakeAdminEndpoint('GET', `/posts/?${DEFAULT_INCLUDE}`, { posts: [] });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      expect(
        refusal(
          await callHostRaw(APP_ORIGIN, 'fetch', {
            path: '/posts/',
            headers: { Authorization: 'Ghost forged-token' },
          }),
        ),
      ).toBe('invalid_argument: Expected no authorization header, which only Admin sets');
      for (const name of ['X-Ghost-Version', 'App-Pragma', 'Cookie', 'X-Forwarded-For']) {
        expect(
          refusal(
            await callHostRaw(APP_ORIGIN, 'fetch', { path: '/posts/', headers: { [name]: 'x' } }),
          ),
          name,
        ).toMatch(/^invalid_argument: /);
      }
      // A body in UTF-7 would carry code injection past the checks on what a write contains.
      expect(
        refusal(
          await callHostRaw(APP_ORIGIN, 'fetch', {
            path: '/posts/',
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=utf-7' },
            body: '{"posts":[{"codeinjection_head":"+ADw-script+AD4-"}]}',
          }),
        ),
      ).toBe('invalid_argument: Expected no content-type header, which only Admin sets');
      expect(postsApi.requests).toHaveLength(0);
    });

    it('sends a write with its body, labelled as JSON', async () => {
      await fakeAppPage(postsApp());
      const tagsApi = fakeAdminEndpoint('POST', '/tags/', ({ body }) => body, { status: 201 });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      const result = await callAppFrame(APP_ORIGIN, 'fetch', {
        path: '/tags/',
        method: 'POST',
        body: JSON.stringify({ tags: [{ name: 'Podcast' }] }),
      });

      expect(answer(result).status).toBe(201);
      expect(tagsApi.requests[0].body).toEqual({ tags: [{ name: 'Podcast' }] });
      expect(tagsApi.requests[0].headers['content-type']).toBe('application/json');
    });

    it('sends a write with cards in its content as it is', async () => {
      await fakeAppPage(postsApp());
      const postsApi = fakeAdminEndpoint('POST', `/posts/?${DEFAULT_INCLUDE}`, ({ body }) => body, {
        status: 201,
      });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      const post = {
        title: 'Episode 1',
        lexical: JSON.stringify({
          root: {
            type: 'root',
            children: [{ type: 'html', html: '<iframe src="https://player.example/1"></iframe>' }],
          },
        }),
        feature_image_caption: 'Art by <a href="https://example.com/">Jo</a>',
      };
      const result = await callAppFrame(APP_ORIGIN, 'fetch', {
        path: '/posts/',
        method: 'POST',
        body: JSON.stringify({ posts: [post] }),
      });

      expect(answer(result).status).toBe(201);
      expect(postsApi.requests[0].body).toEqual({ posts: [post] });
    });

    // An app's request can be refused as unauthorized while the staff session still works.
    it('stays with the app when its request is unauthorized while the session works', async () => {
      await fakeAppPage(postsApp());
      const path = '/posts/';
      fakeAdminEndpoint(
        'GET',
        `${path}?${DEFAULT_INCLUDE}`,
        { errors: [{ type: 'UnauthorizedError', message: 'Invalid token' }] },
        { status: 401 },
      );
      const sessionCheck = fakeAdminEndpoint('GET', '/users/me/', currentUserResponse());
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      const result = await callAppFrame(APP_ORIGIN, 'fetch', { path });

      expect(answer(result).status).toBe(401);
      expect(sessionCheck.requests).toHaveLength(1);
      expect(currentRoute()).toBe(APP_ROUTE);
      await expect.element(appsScreen.frame()).toBeVisible();
    });

    // Ghost's server decides what an app may call, so the bridge sends the request and the app
    // gets the server's answer.
    it('sends a request for any Admin API path, and gives the app the server’s refusal', async () => {
      await fakeAppPage(postsApp());
      const refused = (code: string, message: string) => ({
        errors: [{ type: 'NoPermissionError', code, message }],
      });
      const notAllowed = refused('APP_NOT_ALLOWED', 'Apps are not allowed to access this endpoint');
      const scopeRequired = refused(
        'APP_SCOPE_REQUIRED',
        'This app was not approved for the product:browse scope',
      );
      const tokenApi = fakeAdminEndpoint('GET', /^\/users\/.*\/token\//i, notAllowed, {
        status: 403,
      });
      const tiersApi = fakeAdminEndpoint('GET', '/tiers/', scopeRequired, { status: 403 });
      const bulkDelete = fakeAdminEndpoint('DELETE', '/posts/?filter=tag:news', notAllowed, {
        status: 403,
      });
      const bulkEdit = fakeAdminEndpoint('PUT', '/posts/bulk/?filter=tag:news', notAllowed, {
        status: 403,
      });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      for (const [request, body] of [
        [{ path: '/users/6500000000000000000000c3/token/' }, notAllowed],
        // Not among the scopes the installation was approved for.
        [{ path: '/tiers/' }, scopeRequired],
        [{ path: '/posts/?filter=tag:news', method: 'DELETE' }, notAllowed],
        [{ path: '/posts/bulk/?filter=tag:news', method: 'PUT', body: '{}' }, notAllowed],
      ] as const) {
        const response = answer(await callAppFrame(APP_ORIGIN, 'fetch', request));
        expect(response.status, request.path).toBe(403);
        expect(JSON.parse(response.body), request.path).toEqual(body);
      }
      expect(tokenApi.requests).toHaveLength(1);
      expect(tiersApi.requests).toHaveLength(1);
      expect(bulkDelete.requests).toHaveLength(1);
      expect(bulkEdit.requests).toHaveLength(1);
      expect(tiersApi.requests[0].headers.authorization).toMatch(/^Bearer ghost_app_/);
      // A refusal of the app doesn't end its session
      await expect.element(appsScreen.frame()).toBeVisible();
    });

    it('refuses a request a server-gap check refuses, without sending it', async () => {
      await fakeAppPage(postsApp());
      // Faked so that a request that got through is recorded, rather than failing as unhandled.
      const postsApi = fakeAdminEndpoint('POST', `/posts/?${DEFAULT_INCLUDE}`, ({ body }) => body, {
        status: 201,
      });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      for (const [post, refused] of [
        [{ codeinjection_head: '<script></script>' }, 'codeinjection_head'],
        [{ mobiledoc: '{"version":"0.3.1","cards":[],"sections":[]}' }, 'mobiledoc'],
      ] as const) {
        expect(
          refusal(
            await callAppFrame(APP_ORIGIN, 'fetch', {
              path: '/posts/',
              method: 'POST',
              body: JSON.stringify({ posts: [{ title: 'Hello', ...post }] }),
            }),
          ),
        ).toBe(`blocked: Apps can't send ${refused} to POST /posts/`);
      }
      expect(
        refusal(
          await callAppFrame(APP_ORIGIN, 'fetch', {
            path: '/posts/?source=html',
            method: 'POST',
            body: JSON.stringify({ posts: [{ title: 'Hello', html: '<script></script>' }] }),
          }),
        ),
      ).toBe("blocked: Apps can't use the source parameter on POST /posts/");
      expect(postsApi.requests).toHaveLength(0);
    });

    it('refuses a path the Admin API only redirects, and says its paths end in /', async () => {
      await fakeAppPage(postsApp());
      // As Ghost responds to a path without its trailing `/`.
      const postsApi = fakeAdminEndpoint(
        'GET',
        `/posts?${DEFAULT_INCLUDE}`,
        () => new Response(null, { status: 301, headers: { location: '/ghost/api/admin/posts/' } }),
      );
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      expect(refusal(await callAppFrame(APP_ORIGIN, 'fetch', { path: '/posts' }))).toBe(
        'invalid_path: The Admin API answers /posts only with a redirect: its paths end in /, such as /posts/',
      );
      expect(postsApi.requests).toHaveLength(1);
    });

    it('refuses a path that would leave the Admin API, without sending it', async () => {
      // Uses a page without the SDK, which refuses a URL itself, because Admin can't rely on the
      // SDK.
      await fakeAppPage(postsApp(), { kind: 'raw' });
      await renderAdminApp(APP_ROUTE, { labs });
      await expect.element(appsScreen.frame()).toBeVisible();

      for (const path of [
        '/../../content/posts/',
        '/%2e%2e/%2e%2e/content/posts/',
        'https://evil.example/ghost/api/admin/posts/',
        '//evil.example/posts/',
        'posts/',
      ]) {
        expect(refusal(await callHostRaw(APP_ORIGIN, 'fetch', { path })), path).toMatch(
          /^invalid_path: /,
        );
      }
    });
  });

  it('preserves the native app link and modifiers when its row is clicked', async () => {
    fakeInstallations([installation()]);
    await renderAdminApp('/apps', { labs });
    const link = appsScreen.row('Podcast').getByRole('link', { name: 'Podcast', exact: true });
    await expect.element(link).toBeVisible();
    const activation = vi.fn<(event: { modified: boolean; prevented: boolean }) => void>();
    const linkElement = link.element();
    const observeActivation = (event: Event) => {
      if (
        !(event instanceof MouseEvent) ||
        !(event.target instanceof Node) ||
        !linkElement.contains(event.target)
      ) {
        return;
      }
      activation({ modified: event.ctrlKey || event.metaKey, prevented: event.defaultPrevented });
      // Observe the app's result, then prevent a popup from opening another test runner.
      event.preventDefault();
    };
    document.addEventListener('click', observeActivation);
    try {
      await appsScreen
        .row('Podcast')
        .getByText('Publish episodes and embed players.')
        .click({ modifiers: ['ControlOrMeta'] });
      expect(activation).toHaveBeenCalledExactlyOnceWith({ modified: true, prevented: false });
      await expect.element(link).toHaveAttribute('href', '#/apps/installation-1');
      await expect.poll(currentRoute).toBe('/apps');
    } finally {
      document.removeEventListener('click', observeActivation);
    }
  });

  it('treats a hidden provider details URL as missing', async () => {
    fakeDetails(marketplace);
    await renderAdminApp(DETAILS_ROUTE, { labs });
    await expect.element(page.getByText('Page not found')).toBeVisible();
    await expect.element(appsScreen.details()).not.toBeInTheDocument();
  });

  it('shows who made the app, where it runs, who installed it, and its history', async () => {
    const moved = manifest({
      surfaces: [{ type: 'admin_page', url: 'https://podcast.example.net/admin' }],
    });
    const readApi = fakeDetails(
      installation({
        manifest: moved,
        history: [
          entry('h3', 'changes_approved', '2026-10-03T10:00:00.000Z', {
            moved_to: 'podcast.example.net',
          }),
          entry('h2', 'updated', '2026-10-02T10:00:00.000Z'),
          installedOn('2026-10-01T10:00:00.000Z'),
        ],
      }),
    );

    await renderAdminApp(DETAILS_ROUTE, { labs });

    const details = appsScreen.details();
    await expect
      .element(details)
      .toMatchTextContent(/Made by\s*Example Audio\s*Unverified developer/);
    await expect.element(appsScreen.unverifiedDeveloperBadge()).toBeVisible();
    await expect
      .element(details)
      .toMatchTextContent(
        /Surface\s*A dedicated page in Admin\s*Data accessed by\s*podcast\.example\.net/,
      );
    await expect.element(details).toMatchTextContent('by Jamie Larson');
    // The sections sit one level under the app's name
    await expect.element(page.getByRole('heading', { name: 'History', level: 2 })).toBeVisible();
    await expect(appsScreen.historyEntries()).toHaveCount(3);
    await expect
      .element(appsScreen.historyEntries().nth(0))
      .toMatchTextContent('Moved to podcast.example.net by Jamie Larson');
    await expect.element(appsScreen.historyEntries().nth(1)).toMatchTextContent('Updated');
    await expect
      .element(appsScreen.historyEntries().nth(2))
      .toMatchTextContent('Installed by Jamie Larson');
    expect(new URL(readApi.requests[0].url).searchParams.get('include')).toBe('history');
  });

  it('describes each change to access in its history entry, in the review screen’s words', async () => {
    fakeDetails(
      installation({
        manifest: manifest({ scopes: ['post:browse', 'post:edit'] }),
        history: [
          entry('h4', 'changes_approved', '2026-10-04T10:00:00.000Z', {
            changes: [
              { kind: 'scope', scope: 'post:edit', change: 'added' },
              { kind: 'scope', scope: 'product:browse', change: 'removed' },
            ],
          }),
          entry('h3', 'suspended', '2026-10-03T10:00:00.000Z', {
            changes: [
              { kind: 'scope', scope: 'post:edit', change: 'added' },
              { kind: 'scope', scope: 'product:browse', change: 'removed' },
            ],
          }),
          // Replaced by the next update before anyone approved it.
          entry('h2', 'suspended', '2026-10-02T10:00:00.000Z', {
            changes: [{ kind: 'scope', scope: 'tag:edit', change: 'added' }],
          }),
          {
            ...installedOn('2026-10-01T10:00:00.000Z'),
            changes: [{ kind: 'scope', scope: 'post:browse', change: 'added' }],
          },
        ],
      }),
    );

    await renderAdminApp(DETAILS_ROUTE, { labs });

    // An entry that changed access opens to show what changed.
    await expect(appsScreen.historyEntries()).toHaveCount(4);
    await expect
      .element(appsScreen.historyEntries().nth(0))
      .not.toMatchTextContent('Permissions approved');
    await appsScreen.openHistoryEntry(0);
    await expect
      .element(appsScreen.historyEntries().nth(0))
      .toMatchTextContent(
        /Permissions approved\s*Posts and pages\s*Edit, publish and email posts and pages, change who can read them and their authors, and create tags for them\.\s*No longer requires\s*Tiers/,
      );
    // The approved suspension leaves its changes to the approval, so they show once.
    await expect
      .element(appsScreen.historyEntries().nth(1))
      .toMatchTextContent(/^Updated, needs approval/);
    await expect.element(appsScreen.historyEntries().nth(1)).not.toMatchTextContent('Requested');
    // It has nothing to open, so it's a plain row.
    await expect
      .element(appsScreen.historyEntries().nth(1).getByRole('button'))
      .not.toBeInTheDocument();
    // The replaced one never took effect, so it keeps what it asked for. Opening it closes the
    // first: one entry is open at a time.
    await appsScreen.openHistoryEntry(2);
    await expect
      .element(appsScreen.historyEntries().nth(2))
      .toMatchTextContent(/^Updated, needs approval.*Requested\s*Tags\s*Edit tags\./);
    await expect
      .element(appsScreen.historyEntries().nth(0))
      .not.toMatchTextContent('Permissions approved');
    await appsScreen.openHistoryEntry(3);
    await expect
      .element(appsScreen.historyEntries().nth(3))
      .toMatchTextContent(
        /Permissions approved\s*Posts and pages\s*List, search and read every post and page, drafts included\.$/,
      );
  });

  it('shows the app’s name large under the breadcrumb, with its badges and description, in Admin 7', async () => {
    // Admin 7's sidebar shows the site's member count and revenue.
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    fakeDetails(
      installation({
        manifest: manifest({ development: true }),
        history: [installedOn('2026-10-01T10:00:00.000Z')],
      }),
    );

    await renderAdminApp(DETAILS_ROUTE, { labs: { ...labs, admin7Design: true } });

    await expect.element(appsScreen.detailsTitle()).toMatchTextContent('Podcast');
    await expect.element(appsScreen.details()).toMatchTextContent('Development');
    await expect
      .element(appsScreen.details())
      .toMatchTextContent('Publish episodes and embed players.');
    await expect.element(appsScreen.details()).toMatchTextContent(/Made by\s*Example Audio/);
    await expect.element(page.getByRole('heading', { name: 'Permissions' })).toBeVisible();
    await expect.element(appsScreen.openLink()).toBeVisible();
  });

  // Admin 7's large titles move the name and its badges from the sidebar into the header.
  it.each([
    { admin7Design: false, nameIn: 'the sidebar' },
    { admin7Design: true, nameIn: 'the header' },
  ])(
    'leaves a suspension to the banner, with no badge by the name in $nameIn',
    async ({ admin7Design }) => {
      // Admin 7's sidebar shows the site's member count and revenue.
      fakeAdminStats.memberCount();
      fakeAdminStats.mrr();
      fakeDetails(
        installation({
          status: 'suspended',
          history: [
            entry('h2', 'suspended', '2026-10-02T10:00:00.000Z'),
            installedOn('2026-10-01T10:00:00.000Z'),
          ],
        }),
      );

      await renderAdminApp(DETAILS_ROUTE, { labs: { ...labs, admin7Design } });

      await expect
        .element(appsScreen.needsApproval())
        .toMatchTextContent('Podcast has been updated, and the changes need your approval.');
      await expect.element(page.getByRole('heading', { name: 'Podcast', level: 1 })).toBeVisible();
      await expect
        .element(page.getByText('Needs approval', { exact: true }))
        .not.toBeInTheDocument();
    },
  );

  it('shows that an app’s details are loading', async () => {
    let respond: ((response: Response) => void) | undefined;
    fakeAdminEndpoint(
      'GET',
      readPath('installation-1'),
      () =>
        new Promise<Response>((resolve) => {
          respond = resolve;
        }),
    );

    await renderAdminApp(DETAILS_ROUTE, { labs });

    await expect.element(page.getByTestId('app-details-loading')).toBeVisible();
    // The page can show it's loading before the request reaches the fake, so the fake has to
    // be holding it before it can answer.
    await expect.poll(() => respond).toBeDefined();
    respond?.(Response.json({ app_installations: [installation()] }));
    await expect.element(appsScreen.details()).toMatchTextContent('Permissions');
    await expect.element(page.getByTestId('app-details-loading')).not.toBeInTheDocument();
  });

  it('reads the app’s name before its sections on a narrow screen in Admin 7', async () => {
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    fakeDetails(installation({ history: [installedOn('2026-10-01T10:00:00.000Z')] }));

    // Below the frame's breakpoint the name moves from the header into the sidebar, which
    // shows above the sections.
    await page.viewport(375, 720);
    try {
      await renderAdminApp(DETAILS_ROUTE, { labs: { ...labs, admin7Design: true } });

      const name = page.getByRole('heading', { name: 'Podcast', level: 1 });
      const permissions = page.getByRole('heading', { name: 'Permissions', level: 2 });
      await expect.element(name).toBeVisible();
      await expect.element(permissions).toBeVisible();
      expect(
        name.element().compareDocumentPosition(permissions.element()) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    } finally {
      await page.viewport(1280, 800);
    }
  });

  it('opens an email to the developer from an app’s details when their link is an email address', async () => {
    fakeDetails(
      installation({
        manifest: manifest({
          author: { name: 'Example Audio', url: 'mailto:support@example.com' },
        }),
      }),
    );

    await renderAdminApp(DETAILS_ROUTE, { labs });

    const developer = appsScreen.details().getByRole('link', { name: 'Example Audio' });
    await expect.element(developer).toHaveAttribute('href', 'mailto:support@example.com');
    await expect.element(developer).not.toHaveAttribute('target');
  });

  // The icon URL isn't faked, so a request to it would fail the test.
  it('draws an app’s own icon from the copy Ghost stored, never from the app', async () => {
    const withIcon = installation({
      manifest: manifest({ icon: { url: ICON_URL } }),
      icon_data_url: ICON_DATA_URL,
    });
    fakeInstallations([withIcon]);
    fakeDetails(withIcon);

    await renderAdminApp('/apps', { labs });

    await expect.element(appsScreen.row('Podcast')).toBeVisible();
    const row = appsScreen.row('Podcast').element();
    expect(imageSources(row)).toEqual([ICON_DATA_URL]);
    // An SVG `<image>` has no naturalWidth, but decode() settles once it has loaded.
    await (row.querySelector('image') as SVGImageElement & { decode(): Promise<void> }).decode();
    expect(imageSources(appsScreen.sidebarApps().element())).toEqual([ICON_DATA_URL]);

    await appsScreen.rowActions('Podcast').click();
    await appsScreen.detailsMenuItem().click();

    await expect.element(appsScreen.details()).toMatchTextContent('Example Audio');
    expect(imageSources(appsScreen.details().element())).toEqual([ICON_DATA_URL]);
  });

  it('flattens an app’s own icon to white on its tile and to the nav icons’ colour in the sidebar', async () => {
    fakeInstallations([
      installation({
        manifest: manifest({ icon: { url: ICON_URL } }),
        icon_data_url: ICON_DATA_URL,
      }),
    ]);

    await renderAdminApp('/apps', { labs });

    await expect.element(appsScreen.row('Podcast')).toBeVisible();
    const tileIcon = appsScreen.row('Podcast').element().querySelector('svg:has(mask)')!;
    expect(tileIcon.querySelector('rect')!.getAttribute('fill')).toBe('currentColor');
    expect(tileIcon.parentElement).toHaveClass('text-white');

    const icon = appsScreen
      .sidebarApps()
      .element()
      .querySelector('[data-sidebar=menu-button] > svg:has(mask)')!;
    expect(icon.querySelector('rect')!.getAttribute('fill')).toBe('currentColor');
    expect(icon.getBoundingClientRect().width).toBe(16);
    // A native nav item in the same sidebar, which is neither active nor hovered.
    const nativeIcon = icon
      .closest('[data-sidebar=sidebar]')!
      .querySelector('[data-sidebar=menu-button][data-active=false]:not(:hover) > svg.lucide');
    expect(nativeIcon).not.toBeNull();
    expect(getComputedStyle(icon).color).toBe(getComputedStyle(nativeIcon!).color);
  });

  it('draws the default icon for an app’s own icon without a stored copy', async () => {
    fakeInstallations([installation({ manifest: manifest({ icon: { url: ICON_URL } }) })]);

    await renderAdminApp('/apps', { labs });

    await expect.element(appsScreen.row('Podcast')).toBeVisible();
    const row = appsScreen.row('Podcast').element();
    expect(imageSources(row)).toEqual([]);
    expect(row.querySelector('svg.lucide-app-window')).not.toBeNull();
    expect(imageSources(appsScreen.sidebarApps().element())).toEqual([]);
  });

  it('draws the default icon for a stored copy that doesn’t load', async () => {
    fakeInstallations([
      installation({
        manifest: manifest({ icon: { url: ICON_URL } }),
        icon_data_url: 'data:image/png;base64,bm90IGEgcG5n',
      }),
    ]);

    await renderAdminApp('/apps', { labs });

    await expect.element(appsScreen.row('Podcast')).toBeVisible();
    const row = appsScreen.row('Podcast').element();
    await expect.poll(() => row.querySelector('svg.lucide-app-window')).not.toBeNull();
    expect(imageSources(row)).toEqual([]);
    const sidebar = appsScreen.sidebarApps().element();
    await expect.poll(() => sidebar.querySelector('svg.lucide-app-window')).not.toBeNull();
    expect(imageSources(sidebar)).toEqual([]);
  });

  it('draws the default icon for a stored copy that isn’t an image data URL', async () => {
    fakeInstallations([
      installation({ manifest: manifest({ icon: { url: ICON_URL } }), icon_data_url: ICON_URL }),
    ]);

    await renderAdminApp('/apps', { labs });

    await expect.element(appsScreen.row('Podcast')).toBeVisible();
    expect(imageSources(appsScreen.row('Podcast').element())).toEqual([]);
    expect(imageSources(appsScreen.sidebarApps().element())).toEqual([]);
  });

  it('uninstalls an app from the list, after saying integration keys stay', async () => {
    const installations = fakeInstallations([installation()]);
    const uninstallApi = fakeAdminEndpoint('DELETE', '/apps/installations/installation-1/', () => {
      installations.set([]);
      return new Response(null, { status: 204 });
    });

    await renderAdminApp('/apps', { labs });
    await appsScreen.rowActions('Podcast').click();
    await appsScreen.menuItem('Uninstall').click();

    const dialog = appsScreen.uninstallDialog();
    await expect.element(dialog).toMatchTextContent('Uninstall Podcast?');
    // A copy already open elsewhere closes on its own, not straight away
    await expect
      .element(dialog)
      .toMatchTextContent(
        'The app loses its access to your site straight away, and no one can open it. If someone has it open right now, it will close on its own within the hour.',
      );
    // Once it closes nothing of it runs, so the dialog doesn't say its other requests still work
    await expect.element(dialog).not.toMatchTextContent('anywhere other than Ghost');
    await expect
      .element(appsScreen.integrationKeyNote())
      .toMatchTextContent('Settings › Integrations');
    await dialog.getByRole('button', { name: 'Uninstall' }).click();

    await expect.element(page.getByText('Podcast uninstalled')).toBeVisible();
    await expect.element(appsScreen.emptyState()).toBeVisible();
    expect(uninstallApi.requests).toHaveLength(1);
  });

  it('changes nothing when uninstalling is cancelled', async () => {
    fakeInstallations([installation()]);
    const uninstallApi = fakeUninstall();

    await renderAdminApp('/apps', { labs });
    await appsScreen.rowActions('Podcast').click();
    await appsScreen.menuItem('Uninstall').click();
    await appsScreen.cancelButton().click();

    await expect.element(appsScreen.uninstallDialog()).not.toBeInTheDocument();
    await expect(appsScreen.rows()).toHaveCount(1);
    expect(uninstallApi.requests).toHaveLength(0);
  });

  it('returns to Apps after uninstalling from an app’s details', async () => {
    const installations = fakeInstallations([installation()]);
    fakeDetails(installation({ history: [installedOn('2026-10-01T10:00:00.000Z')] }));
    fakeAdminEndpoint('DELETE', '/apps/installations/installation-1/', () => {
      installations.set([]);
      return new Response(null, { status: 204 });
    });

    await renderAdminApp(DETAILS_ROUTE, { labs });
    await appsScreen.detailsActions().click();
    await appsScreen.menuItem('Uninstall').click();
    await appsScreen.uninstallDialog().getByRole('button', { name: 'Uninstall' }).click();

    await expect.poll(currentRoute).toBe('/apps');
    await expect.element(appsScreen.emptyState()).toBeVisible();
  });

  it('keeps an app installed, and says so, when uninstalling fails', async () => {
    fakeInstallations([installation()]);
    fakeAdminEndpoint(
      'DELETE',
      '/apps/installations/installation-1/',
      () =>
        new Response(JSON.stringify({ errors: [{ message: 'Ghost is having a moment.' }] }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        }),
    );

    await renderAdminApp('/apps', { labs });
    await appsScreen.rowActions('Podcast').click();
    await appsScreen.menuItem('Uninstall').click();
    await appsScreen.uninstallDialog().getByRole('button', { name: 'Uninstall' }).click();

    await expect.element(page.getByText('Ghost is having a moment.')).toBeVisible();
    await expect.element(appsScreen.uninstallDialog()).toBeVisible();
  });

  it('keeps the dialog open while uninstalling, even on Escape', async () => {
    fakeInstallations([installation()]);
    let respond: ((response: Response) => void) | undefined;
    fakeAdminEndpoint(
      'DELETE',
      '/apps/installations/installation-1/',
      () =>
        new Promise<Response>((resolve) => {
          respond = resolve;
        }),
    );

    await renderAdminApp('/apps', { labs });
    await appsScreen.rowActions('Podcast').click();
    await appsScreen.menuItem('Uninstall').click();
    await appsScreen.uninstallDialog().getByRole('button', { name: 'Uninstall' }).click();
    await userEvent.keyboard('{Escape}');

    await expect.element(appsScreen.uninstallDialog()).toBeVisible();
    await expect.poll(() => respond).toBeDefined();
    respond?.(new Response(null, { status: 204 }));
    await expect.element(appsScreen.uninstallDialog()).not.toBeInTheDocument();
  });

  it('marks an app waiting for approval, and leads to the review', async () => {
    const suspended = installation({
      status: 'suspended',
      history: [
        entry('h2', 'suspended', '2026-10-02T10:00:00.000Z'),
        installedOn('2026-10-01T10:00:00.000Z'),
      ],
    });
    fakeInstallations([suspended]);
    fakeDetails(suspended);
    await fakeAppPage(suspended);

    await renderAdminApp('/apps', { labs });
    // The row's Review changes button marks it; there's no badge by the name.
    await expect
      .element(appsScreen.row('Podcast').getByRole('link', { name: 'Review changes' }))
      .toBeVisible();
    await expect.element(appsScreen.row('Podcast')).not.toMatchTextContent('Needs approval');
    await appsScreen.rowActions('Podcast').click();
    await appsScreen.detailsMenuItem().click();

    await expect
      .element(appsScreen.needsApproval())
      .toMatchTextContent('Podcast has been updated, and the changes need your approval.');
    await expect
      .element(appsScreen.historyEntries().first())
      .toMatchTextContent('Updated, needs approval');
    await expect.element(appsScreen.openLink()).not.toBeInTheDocument();
    await appsScreen.reviewChangesLink().click();

    await expect.poll(currentRoute).toBe(APP_ROUTE);
    await expect.element(appsScreen.approveChangesButton()).toBeVisible();
  });

  it('can review changes from the list too', async () => {
    const suspended = installation({ status: 'suspended' });
    fakeInstallations([suspended]);
    await fakeAppPage(suspended);

    await renderAdminApp('/apps', { labs });
    await appsScreen.row('Podcast').getByRole('link', { name: 'Review changes' }).click();

    await expect.poll(currentRoute).toBe(APP_ROUTE);
    await expect.element(appsScreen.approveChangesButton()).toBeVisible();
  });

  it('styles a row as hovered by where the pointer is once its menu closes', async () => {
    fakeInstallations([installation()]);
    await renderAdminApp('/apps', { labs });

    const actions = appsScreen.rowActions('Podcast');
    await actions.click();
    // The menu hangs below the row, so the pointer leaves the row for it.
    await appsScreen.menuItem('Uninstall').hover();
    await userEvent.keyboard('{Escape}');

    await expect.element(appsScreen.menuItem('Uninstall')).not.toBeInTheDocument();
    await expect.element(actions).not.toHaveClass('bg-background');

    // Closed with the pointer still on the row, it stays hovered.
    await actions.click();
    await userEvent.keyboard('{Escape}');
    await expect.element(appsScreen.menuItem('Uninstall')).not.toBeInTheDocument();
    await expect.element(actions).toHaveClass('bg-background');
  });

  it('opens an app the list still shows as waiting, once its changes were withdrawn', async () => {
    fakeInstallations([installation({ status: 'suspended', revision: 1 })]);
    // Starting a session re-checks the manifest, which finds the changes gone and resumes the app.
    // No review is faked: a request for one would fail the test.
    await fakeAppPage(installation({ revision: 2 }));

    await renderAdminApp('/apps', { labs });
    await appsScreen.row('Podcast').getByRole('link', { name: 'Review changes' }).click();

    await expect.element(appsScreen.frame()).toBeVisible();
    await expect.element(appsScreen.installDialog()).not.toBeInTheDocument();
    expect(currentRoute()).toBe(APP_ROUTE);
  });

  it('shows an uninstalled app’s record without offering to uninstall it again', async () => {
    fakeDetails(
      installation({
        status: 'uninstalled',
        history: [
          entry('h2', 'uninstalled', '2026-10-02T10:00:00.000Z'),
          installedOn('2026-10-01T10:00:00.000Z'),
        ],
      }),
    );

    await renderAdminApp(DETAILS_ROUTE, { labs });

    await expect.element(appsScreen.details()).toMatchTextContent('Uninstalled');
    await expect
      .element(appsScreen.historyEntries().first())
      .toMatchTextContent('Uninstalled by Jamie Larson');
    await expect
      .element(page.getByTestId('app-fact').filter({ hasText: 'Uninstalled' }))
      .toMatchTextContent('by Jamie Larson');
    await expect.element(appsScreen.detailsActions()).not.toBeInTheDocument();
    await expect.element(appsScreen.openLink()).not.toBeInTheDocument();
  });

  it('says when an app doesn’t exist', async () => {
    const id = 'abcdefabcdefabcdefabcdef';
    fakeAdminEndpoint(
      'GET',
      readPath(id),
      () =>
        new Response(JSON.stringify({ errors: [{ message: 'App installation not found.' }] }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        }),
    );

    await renderAdminApp(`/apps/details/${id}`, { labs });

    await expect.element(page.getByText('Page not found')).toBeVisible();
  });

  it('says an address that isn’t an app’s doesn’t exist, rather than offering a retry', async () => {
    fakeAdminEndpoint(
      'GET',
      readPath('missing'),
      () =>
        new Response(
          JSON.stringify({ errors: [{ type: 'ValidationError', message: 'Validation error.' }] }),
          { status: 422, headers: { 'content-type': 'application/json' } },
        ),
    );

    await renderAdminApp('/apps/details/missing', { labs });

    await expect.element(page.getByText('Page not found')).toBeVisible();
  });
});
