import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, EmptyIndicator, LoadingIndicator } from '@tryghost/shade/components';
import { Stack, Text } from '@tryghost/shade/primitives';
import { LucideIcon, cn } from '@tryghost/shade/utils';
import { approvedScopes } from '@tryghost/app-contracts';
import type { Layout, SafeArea, StartContext, Theme } from '@tryghost/app-contracts/bridge';
import {
  Link,
  useFramework,
  useLocation,
  useNavigate,
  useParams,
  useRouterDestination,
  useRouterEntry,
} from '@tryghost/admin-x-framework';
import {
  type ActiveAppSession,
  type AppInstallation,
  type AppSession,
  isActiveAppSession,
  useBrowseAppInstallations,
  useReadAppInstallation,
  useStartAppSession,
} from '@tryghost/admin-x-framework/api/app-installations';
import type { ConfigResponseType } from '@tryghost/admin-x-framework/api/config';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { SessionExpiredError } from '@tryghost/admin-x-framework/errors';
import { getSettingValue, useBrowseSettings } from '@tryghost/admin-x-framework/api/settings';
import { type SiteData, useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import type { User } from '@tryghost/admin-x-framework/api/users';
import { apiUrl } from '@tryghost/admin-x-framework/helpers';
import { useFetchApi } from '@tryghost/admin-x-framework/hooks';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import { editorReturnState } from '@/editor/api';
import { usePageTitle } from '@/hooks/use-document-title';
import { useThemeContext } from '@/providers/theme-context';
import { AppCanvas } from './components/app-canvas';
import { MissingAppActions } from './components/missing-app-actions';
import { WithAppFooter } from './components/app-footer';
import { AppOverlay } from './components/app-overlay';
import { AppsGate } from './components/apps-gate';
import { ConsentScreen } from '@/shared/consent-screen';
import { ApproveChanges } from './components/review/approve-changes';
import { Loading } from './components/review/loading';
import { Failed } from './components/review/failed';
import { installFailureOf } from './lib/install-failure';
import { createAppFrameSession } from './lib/app-frame-session';
import { createAppTokenHolder } from './lib/app-token';
import {
  appEntryPath,
  appFrameUrl,
  appPathFromLocation,
  appPathRoute,
  isAppLocation,
} from './lib/app-path';
import { createAdminApiFetch } from './lib/bridge-fetch';
import { useAppReturn } from './lib/use-app-return';
import { useAppTokenRenewal } from './lib/use-app-token-renewal';
import { BridgeError, sessionEnded } from './lib/bridge-error';
import { placeRoute } from './lib/bridge-places';
import { supportLink } from './lib/developer';
import { APP_FRAME_ALLOW, APP_FRAME_SANDBOX, isGhostHost } from './lib/frame';
import {
  isUncodedNotFound,
  refusesStaffUser,
  sessionStartFailure,
  siteBlocksApps,
  type SiteBlocksApps,
  sessionFailureOf,
  type SessionFailure,
} from './lib/app-failure';
import { isInstallationNotFound } from './lib/not-found';
import { reportAppsError } from './lib/report-error';
import { SessionAppsSchema, isDiscoverable } from './lib/session-apps';
import { appPageUrl, servedFrom } from './lib/served-from';

const Centered: React.FC<{ children: React.ReactNode; testId?: string }> = ({
  children,
  testId,
}) => (
  <div className="flex size-full items-center justify-center" data-testid={testId}>
    {children}
  </div>
);

/** How a publisher reaches the developer from a screen where the app couldn't open. */
const ContactSupport: React.FC<{ manifest: AppInstallation['manifest'] }> = ({ manifest }) => {
  const support = supportLink(manifest);
  return (
    <Button variant="outline" asChild>
      <a
        href={support.href}
        rel="noopener noreferrer"
        target={support.opensPage ? '_blank' : undefined}
      >
        Contact support
      </a>
    </Button>
  );
};

const NotResponding: React.FC<{
  installation: AppInstallation;
  startedAt: Date;
  onRetry: () => void;
}> = ({ installation, startedAt, onRetry }) => (
  <Centered testId="app-not-responding">
    <Stack align="center" className="w-full max-w-md" gap="lg">
      <EmptyIndicator
        actions={
          <>
            <ContactSupport manifest={installation.manifest} />
            <Button onClick={onRetry}>Try again</Button>
          </>
        }
        description="Ghost couldn’t reach the app. It might be down, or having a temporary problem."
        title={`${installation.manifest.name} isn’t responding`}
      >
        <LucideIcon.CloudOff />
      </EmptyIndicator>
      <Text size="sm" tone="secondary">
        No response from {servedFrom(installation.manifest)} since {startedAt.toLocaleTimeString()}.
      </Text>
    </Stack>
  </Centered>
);

/**
 * Shown when Ghost couldn't use the app's manifest as the session started. The session's response
 * has no installation, so the app's name comes from the list the sidebar reads.
 *
 * There's no Uninstall here. When Ghost couldn't confirm the app, uninstalling it and installing
 * it again from a link is the one way another developer's key gets pinned, so the screen sends the
 * publisher to the developer instead. Uninstall stays on the app's details page.
 *
 * Nor is there a Contact support link then. The developer's link often lives on the app's own
 * origin, which is the one Ghost couldn't confirm, so the screen offers Back to Apps.
 *
 * An app that needs a later Ghost gets neither, nor Try again, since only a Ghost update helps.
 */
const Unavailable: React.FC<{
  installationId: string;
  failure: SessionFailure;
  onRetry: () => void;
}> = ({ installationId, failure, onRetry }) => {
  const { data, isLoading } = useBrowseAppInstallations({ defaultErrorHandler: false });
  const installation = data?.app_installations.find(({ id }) => id === installationId);
  const name = installation?.manifest.name ?? 'This app';
  const offersSupport = !failure.unconfirmed && !failure.needsNewerGhost;
  const at = installation ? ` at ${servedFrom(installation.manifest)}` : '';
  const explanation = failure.needsNewerGhost
    ? `${failure.needsNewerGhost} It can’t open until Ghost is updated.`
    : failure.unconfirmed
      ? `Ghost couldn’t confirm the app${at} is the one you installed. Contact its developer, and don’t install it again from a link until they’ve fixed it.`
      : `Ghost couldn’t load the app${at}. It might be down or misconfigured.`;
  return (
    <Centered testId="app-unavailable">
      <EmptyIndicator
        actions={
          <>
            {/* Held in place until the list arrives, so no button changes or moves under the cursor. */}
            {offersSupport && isLoading ? (
              <Button className="invisible" tabIndex={-1} variant="outline" aria-hidden>
                Contact support
              </Button>
            ) : offersSupport && installation ? (
              <ContactSupport manifest={installation.manifest} />
            ) : (
              <Button variant="outline" asChild>
                <Link to="/apps">Back to Apps</Link>
              </Button>
            )}
            {!failure.needsNewerGhost && <Button onClick={onRetry}>Try again</Button>}
          </>
        }
        description={
          <>
            {explanation}
            <span className="mt-2 block font-mono text-xs" data-testid="app-failure-code">
              {failure.code}
            </span>
          </>
        }
        title={
          failure.unconfirmed
            ? `Ghost couldn’t confirm this is ${installation?.manifest.name ?? 'the app you installed'}`
            : failure.needsNewerGhost
              ? `${name} needs a newer version of Ghost`
              : `${name} isn’t available right now`
        }
      >
        <LucideIcon.TriangleAlert />
      </EmptyIndicator>
    </Centered>
  );
};

/** Returns the number of the app navigation an Admin location was created for, if any. */
function appMoveOf(state: unknown): number | undefined {
  const move = (state as { appMove?: unknown } | null)?.appMove;
  return typeof move === 'number' ? move : undefined;
}

/**
 * Shows the app page's title as the document title while the page is open, once the page has set
 * one. Admin's own title comes back when the page closes.
 */
function useAppTitle(appName: string, title: string | undefined) {
  usePageTitle(title === undefined ? undefined : title ? `${title} · ${appName}` : appName);
}

/** A session with when it arrived, by `Date.now()`, which its token's lifetime counts from. */
type ReceivedSession<Session extends AppSession = AppSession> = Session & { receivedAt: number };

const SESSION_END_SEARCH_PARAMS: Record<string, string> = {};

/**
 * Ends the session when a fresh read of the installation shows a higher session revision than the
 * one the session started with. The app would then be running an unapproved manifest, at an old
 * URL, or nothing at all. Only a read made during this session counts, and only a higher session
 * revision ends it. It only increases, so a read sent before the session started that arrives after
 * it shows a lower one.
 *
 * Returns the installation as last read during the session, so a change that leaves the session
 * running, such as an approved new name or a new icon, shows around the app. A read older than the
 * session's installation, by its revision, doesn't.
 *
 * This only sees changes this tab reads. Ghost catches the rest: the app's calls are refused once
 * the installation isn't active or its tokens are deleted, and renewing the token ends the session
 * once its session revision changed.
 */
function useSessionEnd(session: AppSession, onEnded: () => void): AppInstallation {
  const [since] = useState(() => Date.now());
  const started = session.installation.session_revision;
  const { data, dataUpdatedAt, isFetching } = useReadAppInstallation(session.installation.id, {
    defaultErrorHandler: false,
    // Without the history the details page shows; this one has no use for it.
    searchParams: SESSION_END_SEARCH_PARAMS,
    // The session's response already includes the current installation, so opening the page doesn't
    // read it again. This only fills an empty cache. Anything a previous session left there is
    // older than `since`.
    initialData: { app_installations: [session.installation] },
    refetchOnMount: false,
    // A change made in the meantime shows up when the publisher comes back to the tab. TanStack
    // Query reacts to the tab becoming visible again, not to the window regaining focus, so a
    // change made in another window side by side isn't seen until the page next opens.
    refetchOnWindowFocus: 'always',
  });
  const read = dataUpdatedAt >= since ? data?.app_installations[0] : undefined;
  const sessionRevision = read?.session_revision;
  useEffect(() => {
    if (!isFetching && sessionRevision !== undefined && sessionRevision > started) {
      onEnded();
    }
  }, [isFetching, onEnded, sessionRevision, started]);
  return read && read.revision >= session.installation.revision ? read : session.installation;
}

const NO_INSETS: SafeArea = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * The app's page, loaded from its own URL in a sandboxed frame and connected to Admin by the
 * bridge. The frame stays hidden until the app has started, which is what the `ready` status means.
 * A page that never sends a hello, or doesn't start in time, gets the not-responding state, and the
 * rest of Admin stays usable either way. `createAppFrameSession` handles all of that. This
 * component renders the session's state and keeps the session updated with Admin's location.
 */
const AppFrame: React.FC<{
  session: ReceivedSession<ActiveAppSession>;
  site: SiteData;
  user: User;
  timezone: string;
  accentColor: string;
  onEnded: () => void;
}> = ({ session, site, user, timezone, accentColor, onEnded }) => {
  const { installation } = session;
  // What the page shows around the app. The frame stays pinned to the session's installation.
  const shown = useSessionEnd(session, onEnded);
  const fetchApi = useFetchApi();
  // Owned by this session, like the frame's session below, and renewed in place, so a new token
  // never reloads the frame.
  const [tokenHolder] = useState(() =>
    createAppTokenHolder({
      token: session.token,
      receivedAt: session.receivedAt,
      onError: reportAppsError,
    }),
  );
  const navigate = useNavigate();
  const location = useLocation();
  const { ghostVersion } = useFramework();
  const { resolvedTheme } = useThemeContext();
  const url = appPageUrl(installation.manifest);
  const surfaceOrigin = new URL(url).origin;
  const { id, manifest } = installation;

  const entryPath = appEntryPath(url);
  const path = appPathFromLocation(id, location, entryPath);
  const move = appMoveOf(location.state);
  const theme = useMemo<Theme>(
    () => ({ mode: resolvedTheme, accent_color: accentColor }),
    [resolvedTheme, accentColor],
  );
  // The canvas measures it before the page can connect.
  const [layout, setLayout] = useState<Layout>({
    safeArea: NO_INSETS,
    overlaySafeArea: NO_INSETS,
  });

  const context: StartContext = {
    site: { url: site.url, title: site.title, timezone, locale: site.locale },
    user: { id: user.id, role: user.roles[0]?.name ?? '' },
    theme,
    session: { revision: installation.session_revision },
    scopes: [...manifest.scopes],
    path,
    layout,
  };
  // Read when the page connects, so the app starts with Admin's context at that moment.
  const contextRef = useRef(context);
  contextRef.current = context;
  // The session outlives navigations, so it mustn't hold on to a `navigate` that may not.
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  // Where Admin is going when the app asks to navigate. If that's away from the app, the publisher
  // started the navigation, and the app mustn't override it by navigating Admin itself. Read from
  // the router when the app asks, because React may not have rendered a navigation that has started
  // or finished. The router stays the same for the whole session.
  const routerDestination = useRouterDestination();
  const routerEntry = useRouterEntry();
  const navigateForApp = (to: string, options?: { replace?: boolean; state?: unknown }) => {
    const destination = routerDestination();
    if (destination !== undefined && !isAppLocation(id, { pathname: destination })) {
      return false;
    }
    navigateRef.current(to, options);
    return true;
  };

  // Created once per `AppFrame`. A second session would bind to a frame whose page has already sent
  // its hello, and would mark the app unresponsive. Its inputs don't change: a new installation or
  // URL remounts `AppFrame` by key, and Ghost's version is fixed while Admin runs. Side effects
  // start and stop with the frame, through `attach`, the frame's ref, not an effect: Strict Mode's
  // double effects would end a live session.
  const [frameSession] = useState(() =>
    createAppFrameSession({
      surfaceOrigin,
      context: () => contextRef.current,
      // The scopes approved when the session started, which a change to them ends.
      fetchAdminApi: createAdminApiFetch({
        apiRoot: new URL(apiUrl('/')),
        approvedScopes: approvedScopes(manifest.scopes),
        ghostVersion,
        token: tokenHolder,
      }),
      checkSession: async (signal, purpose) => {
        // Back within the same app preserves the frame but changes the return page.
        const callerEntry = routerEntry();
        // A grant can change in another tab. A cached or already pending sidebar request
        // can predate the change, so start a fresh read for this call.
        let result;
        try {
          const data = await fetchApi<unknown>(apiUrl('/apps/installations/'), { signal });
          result = SessionAppsSchema.parse(data);
        } catch (error) {
          if (!signal.aborted) {
            reportAppsError(error);
          }
          throw new BridgeError('network_error', 'Couldn’t check the app’s current permissions');
        }
        if (signal.aborted) {
          throw sessionEnded();
        }
        const installations = result.app_installations;
        const caller = installations.find((item) => item.id === id);
        if (
          caller?.status !== 'active' ||
          caller.session_revision !== installation.session_revision ||
          caller.manifest.identity_key.x !== manifest.identity_key.x
        ) {
          onEnded();
          throw sessionEnded();
        }
        if (purpose === 'install' && (!callerEntry || callerEntry !== routerEntry())) {
          throw new BridgeError('rejected', 'The publisher left the page requesting installation');
        }
        return {
          caller: { ...caller, status: caller.status },
          installations: installations.filter(isDiscoverable),
        };
      },
      navigate: (next, { replace, move: appMove }) =>
        navigateForApp(appPathRoute(id, next, entryPath), { replace, state: { appMove } }),
      // Wherever the app opens, Admin records the way back to it. The app can't set this.
      open: (place, appPath) =>
        navigateForApp(placeRoute(place), {
          state:
            'app' in place || 'install' in place
              ? { fromApp: true }
              : editorReturnState(appPathRoute(id, appPath, entryPath)),
        }),
    }),
  );
  const { status, title, attempt, startedAt, overlay } = useSyncExternalStore(
    frameSession.subscribe,
    frameSession.getState,
  );
  const [pageFrame, setPageFrame] = useState<HTMLIFrameElement | null>(null);
  const attachFrame = useCallback(
    (frame: HTMLIFrameElement | null) => {
      frameSession.attach(frame);
      setPageFrame(frame);
    },
    [frameSession],
  );
  // Each load of the frame opens the app's page at the app's current route, so a reload of Admin,
  // or coming back to the app, shows the page the publisher was on, also in a multi-page app. The
  // address is fixed for the life of the frame: changing it would reload the page.
  const [frameSource, setFrameSource] = useState(() => ({ attempt, src: appFrameUrl(url, path) }));
  if (frameSource.attempt !== attempt) {
    setFrameSource({ attempt, src: appFrameUrl(url, path) });
  }

  useAppTitle(shown.manifest.name, title);
  useAppTokenRenewal(tokenHolder, { installation, running: status !== 'failed', onEnded });

  // Runs for every location, keyed by `location.key`. React Router commits in a transition, so a
  // location it commits can lag behind the app, which may have moved on since, and quick moves can
  // merge into one location on a route Admin was already on. The move markers tell those apart
  // from Admin's own navigations.
  useEffect(() => frameSession.pathChanged(path, move), [frameSession, location.key, path, move]);
  useEffect(() => frameSession.themeChanged(theme), [frameSession, theme]);
  useEffect(() => frameSession.layoutChanged(layout), [frameSession, layout]);

  if (status === 'failed') {
    return (
      <NotResponding installation={shown} startedAt={startedAt} onRetry={frameSession.restart} />
    );
  }

  return (
    <AppCanvas
      app={shown}
      placeholder={
        status === 'loading' && (
          <div className="absolute inset-0 flex items-center justify-center">
            <LoadingIndicator size="lg" />
          </div>
        )
      }
      onLayoutChange={setLayout}
    >
      <iframe
        key={attempt}
        ref={attachFrame}
        allow={APP_FRAME_ALLOW}
        aria-hidden={status !== 'ready'}
        // Hidden, not transparent: a frame that's still loading mustn't take focus or clicks.
        // A block, with no border: inline, the frame would sit on the text baseline and
        // leave a gap under itself for the page to scroll.
        className={cn('block size-full border-0', status !== 'ready' && 'invisible')}
        data-testid="app-frame"
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox={APP_FRAME_SANDBOX}
        src={frameSource.src}
        title={shown.manifest.name}
      />
      {/* Once the page has started, so it doesn't slow the page's own load. */}
      {status === 'ready' && (
        <AppOverlay
          key={`overlay ${attempt}`}
          colorScheme={resolvedTheme}
          pageFrame={pageFrame}
          safeArea={layout.overlaySafeArea}
          // The page's current address, so dialogs get that page's stylesheets.
          src={appFrameUrl(url, path)}
          tint={overlay}
          title={shown.manifest.name}
          onDismiss={frameSession.overlayDismissed}
          onLeft={frameSession.overlayLeft}
        />
      )}
    </AppCanvas>
  );
};

/**
 * The page of an app that shouldn't be framed: it's on Ghost's own host, so it would be
 * Ghost, or be sent Ghost's cookies. Nothing of it loads.
 */
const NotFramed: React.FC<{ installation: AppInstallation }> = ({ installation }) => (
  <Centered testId="app-not-framed">
    <EmptyIndicator
      actions={
        <Button variant="outline" asChild>
          <Link to="/apps">Back to Apps</Link>
        </Button>
      }
      description="Its page is on the same host as Ghost, which Admin doesn’t show, even on another port. Reinstall the app from its own host."
      title={`${installation.manifest.name} can’t open here`}
    >
      <LucideIcon.ShieldOff />
    </EmptyIndicator>
  </Centered>
);

/**
 * An active app loads in its frame, once its page is known to be somewhere other than
 * Ghost: Admin's own host, or the site's, which Admin may be served from too. Nothing
 * is framed until the site's address is known, so the check can't be skipped by timing,
 * or by the site's address failing to load. Nothing is framed before the staff user is known
 * either, so the app never starts without knowing who is using it. The host check applies
 * to the URL the frame starts from; `isGhostHost` describes what it doesn't cover.
 */
const ActiveApp: React.FC<{
  session: ReceivedSession<ActiveAppSession>;
  onEnded: () => void;
}> = ({ session, onEnded }) => {
  const { installation } = session;
  const site = useBrowseSite({ defaultErrorHandler: false });
  const settings = useBrowseSettings({ defaultErrorHandler: false });
  // This hook reports its own failure, which Admin's other screens rely on.
  const user = useCurrentUser();
  const error = site.error ?? settings.error;
  useEffect(() => {
    if (error) {
      reportAppsError(error);
    }
  }, [error]);
  if (!site.data || !settings.data || !user.data) {
    let failure: { message: string; retry: () => unknown } | undefined;
    if (site.error) {
      failure = {
        message: 'Couldn’t load the site’s address, which opening an app needs.',
        retry: site.refetch,
      };
    } else if (settings.error) {
      failure = {
        message: 'Couldn’t load the site’s settings, which opening an app needs.',
        retry: settings.refetch,
      };
    } else if (user.error) {
      failure = {
        message: 'Couldn’t load your account, which opening an app needs.',
        retry: user.refetch,
      };
    }
    return (
      <WithAppFooter app={installation}>
        <Centered>
          {failure ? (
            <Stack align="center" gap="md">
              <Text tone="secondary">{failure.message}</Text>
              <Button variant="outline" onClick={() => void failure.retry()}>
                Retry
              </Button>
            </Stack>
          ) : (
            <LoadingIndicator size="md" />
          )}
        </Centered>
      </WithAppFooter>
    );
  }
  const ghostUrls = [window.location.href, site.data.site.url];
  if (isGhostHost(appPageUrl(installation.manifest), ghostUrls)) {
    return (
      <WithAppFooter app={installation}>
        <NotFramed installation={installation} />
      </WithAppFooter>
    );
  }
  const { settings: values } = settings.data;
  const surfaceOrigin = new URL(appPageUrl(installation.manifest)).origin;
  return (
    <AppFrame
      // The frame's session is created for one installation at one origin.
      key={`${installation.id} ${surfaceOrigin}`}
      accentColor={
        getSettingValue<string>(values, 'accent_color') ?? site.data.site.accent_color ?? ''
      }
      session={session}
      site={site.data.site}
      timezone={getSiteTimezone(values)}
      user={user.data}
      onEnded={onEnded}
    />
  );
};

const Suspended: React.FC<{
  installation: AppInstallation;
  onRestart: () => void;
  checkStatus: boolean;
}> = ({ installation, onRestart, checkStatus }) => {
  // A different administrator may have acted while this review was open.
  // Read Ghost's installation first. Cancel alone shouldn't start a session.
  const read = useReadAppInstallation(installation.id, {
    enabled: checkStatus,
    defaultErrorHandler: false,
    searchParams: SESSION_END_SEARCH_PARAMS,
    refetchOnMount: 'always',
    retry: false,
  });
  const current = checkStatus && read.isFetchedAfterMount ? read : undefined;
  const status = current?.isSuccess ? current.data?.app_installations[0]?.status : undefined;
  useEffect(() => {
    if (status === 'active') {
      onRestart();
    }
  }, [status, onRestart]);
  if (refusesStaffUser(current?.error)) {
    return <NoAppsAccess />;
  }
  if (status === 'uninstalled') {
    return <NotInstalled />;
  }
  return (
    <WithAppFooter app={installation}>
      <Centered testId="app-needs-approval">
        <EmptyIndicator
          actions={<Button onClick={onRestart}>Review changes</Button>}
          description="It’s been updated and needs your approval before it can open."
          title={`${installation.manifest.name} needs approval`}
        >
          <LucideIcon.ShieldAlert />
        </EmptyIndicator>
      </Centered>
    </WithAppFooter>
  );
};

const SITE_BLOCKS_APPS: Record<
  SiteBlocksApps,
  { testId: string; title: string; description: string; retry: boolean }
> = {
  'new-auth-engine': {
    testId: 'app-needs-new-auth-engine',
    title: 'Apps aren’t available on this site',
    description: 'Apps need Ghost’s new auth engine, which this site doesn’t use yet.',
    retry: false,
  },
  restart: {
    testId: 'apps-need-restart',
    title: 'Apps aren’t available on this site',
    description: 'Apps were turned on after Ghost started, so they open once Ghost restarts.',
    retry: true,
  },
  off: {
    testId: 'apps-turned-off',
    title: 'Apps are turned off on this site',
    description: 'Apps can’t open while they’re turned off.',
    retry: false,
  },
};

/**
 * Shown when no app opens on the site, whichever app it is. Nothing about the app is wrong. Only
 * a restart that Ghost is waiting for clears without changing the site's setup, so that's the one
 * reason with a Try again. With apps turned off, Admin's Apps screens can't load either, so the
 * way back leads out of Apps.
 */
const AppsBlocked: React.FC<{ reason: SiteBlocksApps; onRetry: () => void }> = ({
  reason,
  onRetry,
}) => {
  const { testId, title, description, retry } = SITE_BLOCKS_APPS[reason];
  return (
    <Centered testId={testId}>
      <EmptyIndicator
        actions={
          <>
            <Button variant="outline" asChild>
              {reason === 'off' ? (
                <Link to="/">Back to Admin</Link>
              ) : (
                <Link to="/apps">Back to Apps</Link>
              )}
            </Button>
            {retry && <Button onClick={onRetry}>Try again</Button>}
          </>
        }
        description={description}
        title={title}
      >
        <LucideIcon.LayoutGrid />
      </EmptyIndicator>
    </Centered>
  );
};

/** Shown when Ghost won't open apps for the staff user, whichever app it is. */
const NoAppsAccess: React.FC = () => (
  <Centered testId="apps-access-denied">
    <EmptyIndicator
      actions={
        <Button variant="outline" asChild>
          <Link to="/">Back to Admin</Link>
        </Button>
      }
      description="Only Administrators and the Owner can open apps."
      title="You don’t have access to apps"
    >
      <LucideIcon.Lock />
    </EmptyIndicator>
  </Centered>
);

const NotInstalled: React.FC = () => {
  const { fromApp, linkedAppId, close } = useAppReturn();
  // A linked app can disappear between resolving its ID and starting the session.
  return (
    <Centered testId="app-not-installed">
      <EmptyIndicator
        actions={
          fromApp ? (
            <MissingAppActions appId={linkedAppId} onIgnore={close} />
          ) : (
            <Button asChild>
              <Link to="/apps">Go to Apps</Link>
            </Button>
          )
        }
        description={fromApp ? undefined : 'It may have been uninstalled.'}
        title="This app isn’t installed"
      >
        <LucideIcon.LayoutGrid />
      </EmptyIndicator>
    </Centered>
  );
};

/**
 * Starts a session of the app when the page opens, and again on `restart` or `retry`. Ghost first
 * re-checks the app's manifest, and only its response decides what the page shows. No part of the
 * app loads before then.
 */
function useAppSession(installationId: string): {
  settled: boolean;
  session?: ReceivedSession;
  error?: unknown;
  /** The suspended app to return to if the publisher cancels during a refresh. */
  outdated?: AppInstallation;
  /** Ends this session and starts a new one, for example after approving changes. */
  restart: (outdated?: AppInstallation) => void;
  /** Starts a session that failed to start again, for the same reason as before. */
  retry: () => void;
} {
  const { mutateAsync: start } = useStartAppSession();
  const fetchApi = useFetchApi();
  const [{ generation, outdated }, setStarted] = useState<{
    generation: number;
    outdated?: AppInstallation;
  }>({ generation: 0 });

  // One start per open and per restart. Each start is its own query that never goes stale, isn't
  // retried, and is removed once nothing renders it.
  const { data, error, isPending } = useQuery({
    queryKey: ['app-session', installationId, generation],
    // `null` when there's nothing to open, because a query can't return `undefined`. Stamped as
    // it arrives: the frame that holds its token can mount much later.
    queryFn: async (): Promise<ReceivedSession | null> => {
      let session: AppSession | undefined;
      try {
        session = (await start(installationId)).app_sessions[0];
      } catch (failed) {
        // Read past Admin's copy of the config, which gates Apps: refreshing it with apps off
        // would turn this page into Admin's not found screen
        throw await sessionStartFailure(
          failed,
          async () => (await fetchApi<ConfigResponseType>(apiUrl('/config/'))).config,
        );
      }
      return session ? { ...session, receivedAt: Date.now() } : null;
    },
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const restart = useCallback(
    (previous?: AppInstallation) =>
      setStarted((started) => ({ generation: started.generation + 1, outdated: previous })),
    [],
  );
  const retry = useCallback(
    () => setStarted((started) => ({ ...started, generation: started.generation + 1 })),
    [],
  );
  return {
    settled: !isPending,
    session: data ?? undefined,
    error: error ?? undefined,
    outdated,
    restart,
    retry,
  };
}

/**
 * `/apps/:installationId/*`. Only an active installation loads, in its own session. The rest of the
 * path is the app's own route, which the bridge passes to the app.
 */
const AppPage: React.FC<{ installationId: string }> = ({ installationId }) => {
  const { settled, session, error, outdated, restart, retry } = useAppSession(installationId);
  const { fromApp, close } = useAppReturn();
  const [dismissed, setDismissed] = useState<AppInstallation>();
  const restartSession = useCallback(() => {
    setDismissed(undefined);
    restart();
  }, [restart]);
  const cancelReview = (installation: AppInstallation) =>
    fromApp ? close() : setDismissed(installation);
  const failure = sessionFailureOf(error);
  const blocked = siteBlocksApps(error);
  const denied = refusesStaffUser(error);
  // A 404 without a code from this route isn't about the installation
  const notFound = !isUncodedNotFound(error) && isInstallationNotFound(error);
  // Admin's API layer is sending the publisher to sign in
  const signingIn = error instanceof SessionExpiredError;
  const appFailed = failure !== undefined || blocked !== undefined || denied;
  useEffect(() => {
    if (error && !notFound && !appFailed && !signingIn) {
      reportAppsError(error);
    }
  }, [error, notFound, appFailed, signingIn]);

  let body: React.ReactNode;
  if (isActiveAppSession(session)) {
    // Another administrator may have approved while a dismissed review was refreshing.
    body = <ActiveApp session={session} onEnded={restartSession} />;
  } else if (dismissed && (!settled || session?.preview)) {
    // Cancel hides a pending review. A failed refresh or a missing installation
    // still belongs on the corresponding app page.
    body = (
      <Suspended
        checkStatus={settled}
        installation={session?.installation ?? dismissed}
        onRestart={restartSession}
      />
    );
  } else if (!settled && outdated) {
    const cancel = () => cancelReview(outdated);
    body = (
      <ConsentScreen testId="app-refreshing-review" onCancel={cancel}>
        <Loading onCancel={cancel} />
      </ConsentScreen>
    );
  } else if (!settled || signingIn) {
    body = (
      <Centered testId={signingIn ? 'app-signing-in' : undefined}>
        <LoadingIndicator size="md" />
      </Centered>
    );
  } else if (session?.preview) {
    body = (
      <div className="size-full" data-testid="app-needs-approval">
        <ApproveChanges
          afterOutdatedReview={Boolean(outdated)}
          preview={session.preview}
          onApproved={restart}
          onClose={() => cancelReview(session.installation)}
          onOutdated={() => restart(session.installation)}
        />
      </div>
    );
  } else if (blocked) {
    body = <AppsBlocked reason={blocked} onRetry={retry} />;
  } else if (denied) {
    body = <NoAppsAccess />;
  } else if (!dismissed && outdated && error && !notFound) {
    const cancel = () => cancelReview(outdated);
    body = (
      <ConsentScreen testId="app-refresh-failed" onCancel={cancel}>
        <Failed
          attempted="check"
          failure={installFailureOf(error)}
          onClose={cancel}
          onRetry={retry}
        />
      </ConsentScreen>
    );
  } else if (failure) {
    body = <Unavailable failure={failure} installationId={installationId} onRetry={retry} />;
  } else if (error && !notFound) {
    body = (
      <Centered>
        <Stack align="center" gap="md">
          <Text tone="secondary">Couldn’t load this app. Please try again.</Text>
          <Button variant="outline" onClick={retry}>
            Retry
          </Button>
        </Stack>
      </Centered>
    );
  } else {
    // Not found, uninstalled, or an empty response: the only thing to show is the way back.
    body = <NotInstalled />;
  }

  // Ghost keeps the nav and the footer; the rest is the app's, edge to edge. Only the frame
  // scrolls, so the footer stays in view. Like Admin's own screens, the app brings its page gutter
  // (Shade's page templates do), so it can bleed a sticky header or a scrolling row to the edge.
  return (
    <div className="size-full" data-testid="app-page">
      {body}
    </div>
  );
};

const AppPageScreen: React.FC = () => {
  const { installationId = '' } = useParams();
  return (
    <AppsGate>
      {/* A page per installation, so nothing still running for one app acts on another. */}
      <AppPage key={installationId} installationId={installationId} />
    </AppsGate>
  );
};

export default AppPageScreen;
