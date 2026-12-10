import React from 'react';
import { Navigate, useLocation, useNavigate } from '@tryghost/admin-x-framework';
import {
  useBrowseAppInstallations,
  useStartSlotSession,
} from '@tryghost/admin-x-framework/api/app-installations';
import { AppPage, type AppHost } from './app-page';
import { AppsGate } from './components/apps-gate';
import { BROWSE_ROUTE, appRoute, authorizeRoute } from './lib/routes';
import { useHasMarketplace } from './lib/use-marketplace';

const APPS_ROUTE = '/apps';

/**
 * Opens Admin's approval page for the app at `manifestUrl` in place of the marketplace, as an
 * OAuth sign-in would. Deny comes back to the marketplace's route the publisher was on. An app the
 * site has from that manifest URL already opens instead, so the marketplace's Open on an
 * installed app's listing goes straight to it.
 */
function useOpenAuthorize(): (manifestUrl: string) => boolean {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { data } = useBrowseAppInstallations();
  return (manifestUrl) => {
    const installed = data?.app_installations.find(
      (installation) => installation.manifest_url === manifestUrl,
    );
    navigate(installed ? appRoute(installed.id) : authorizeRoute(manifestUrl, pathname));
    return true;
  };
}

/**
 * `/apps/browse/*`: the marketplace, the app the site's config sets up in its `marketplace`
 * slot. It's part of Admin, so it has no footer, and it alone can ask Admin to install an app.
 * The rest of the path is the marketplace's own route, such as an app's listing.
 */
const Marketplace: React.FC = () => {
  const { mutateAsync: start } = useStartSlotSession();
  const openInstall = useOpenAuthorize();
  const host: AppHost = {
    adminRoute: BROWSE_ROUTE,
    start: () => start('marketplace'),
    footer: false,
    openInstall,
    // The config's marketplace went away since Admin loaded it.
    nothingToOpen: <Navigate to={APPS_ROUTE} replace />,
  };
  return <AppPage host={host} />;
};

/** Browse is the marketplace: a site whose config sets none up has no Browse, so goes to Apps. */
const MarketplaceOrApps: React.FC = () =>
  useHasMarketplace() ? <Marketplace /> : <Navigate to={APPS_ROUTE} replace />;

const Browse: React.FC = () => (
  <AppsGate>
    <MarketplaceOrApps />
  </AppsGate>
);

export default Browse;
