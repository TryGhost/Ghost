import { useLocation } from '@tryghost/admin-x-framework';
import type { AppInstallation } from '@tryghost/admin-x-framework/api/app-installations';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { canSeeApps } from '@/apps/permissions';
import { isAppLocation } from './app-path';
import { BROWSE_ROUTE, appRoute } from './routes';
import { useHasMarketplace } from './use-marketplace';
import { useInstalledApps } from './use-app-pins';

export interface SidebarApp {
  installation: AppInstallation;
  to: string;
  isActive: boolean;
  isPinned: boolean;
}

export interface SidebarApps {
  /**
   * False until the installations have loaded, if they fail to, and on a site with neither a
   * marketplace nor an installed app, which has nothing to list.
   */
  visible: boolean;
  /** The eyebrow is the current page: on Apps, and on Browse once Browse isn't listed. */
  appsActive: boolean;
  /**
   * Browse, listed under the eyebrow only until an app is installed, and only on a site with a
   * marketplace. After that, Browse is reached from the Apps page.
   */
  browse?: { to: string; isActive: boolean };
  apps: SidebarApp[];
  canPinMore: boolean;
  setPinned: (installationId: string, pinned: boolean) => void;
}

/**
 * The installation that's open: the app itself, at any of its pages, its
 * details, or the review of its changes.
 */
function openInstallationId(
  pathname: string,
  search: string,
  installations: AppInstallation[],
): string | undefined {
  if (isBrowsePage(pathname)) {
    return undefined;
  }
  if (/^\/apps\/install\/?$/.test(pathname)) {
    const manifestUrl = new URLSearchParams(search).get('manifest');
    return installations.find((installation) => installation.manifest_url === manifestUrl)?.id;
  }
  const details = /^\/apps\/details\/([^/]+)\/?$/.exec(pathname);
  if (details) {
    return details[1];
  }
  return /^\/apps\/([^/]+)(?:\/|$)/.exec(pathname)?.[1];
}

/** Browse, or any of the marketplace's own routes under it, such as an app's listing. */
function isBrowsePage(pathname: string): boolean {
  return isAppLocation(BROWSE_ROUTE, { pathname });
}

/**
 * The apps the sidebar lists under "Apps", for the Owner and Administrators
 * with the `apps` Labs flag on. On the Apps page that's every installed app,
 * pinned ones first; elsewhere only the pinned apps, plus the open app if it
 * isn't pinned. With nothing installed, Browse is listed under the eyebrow
 * instead, so there's a way in from anywhere. Hidden while the installations
 * load, or if they fail to.
 */
export function useSidebarApps(): SidebarApps {
  const enabled = useFeatureFlag('apps');
  const { data: currentUser } = useCurrentUser();
  const visibleToUser = canSeeApps(currentUser, enabled);
  // Any failure just hides the section.
  const { installations, pins } = useInstalledApps({ enabled: visibleToUser });
  const { pathname, search } = useLocation();
  const hasMarketplace = useHasMarketplace();

  const onAppsPage = /^\/apps\/?$/.test(pathname);
  const openId = openInstallationId(pathname, search, installations);

  const byId = new Map(installations.map((installation) => [installation.id, installation]));
  const pinned = pins.pinnedIds.flatMap((id) => byId.get(id) ?? []);
  const unpinned = installations.filter((installation) => !pins.isPinned(installation.id));
  const listed = onAppsPage
    ? [...pinned, ...unpinned]
    : [...pinned, ...unpinned.filter((installation) => installation.id === openId)];

  const visible = visibleToUser && pins.isLoaded && (hasMarketplace || installations.length > 0);
  const onBrowsePage = isBrowsePage(pathname);
  const browse =
    visible && hasMarketplace && installations.length === 0
      ? { to: BROWSE_ROUTE, isActive: onBrowsePage }
      : undefined;
  return {
    visible,
    appsActive: onAppsPage || (onBrowsePage && !browse),
    browse,
    apps: listed.map((installation) => ({
      installation,
      to: appRoute(installation.id),
      isActive: installation.id === openId,
      isPinned: pins.isPinned(installation.id),
    })),
    canPinMore: pins.canPinMore,
    setPinned: pins.setPinned,
  };
}
