import React, { useEffect } from 'react';
import { EmptyIndicator } from '@tryghost/shade/components';
import { Box, Container } from '@tryghost/shade/primitives';
import { LucideIcon } from '@tryghost/shade/utils';
import { useNavigate, useQueryClient } from '@tryghost/admin-x-framework';
import {
  appInstallationsDataType,
  useStartSlotSession,
} from '@tryghost/admin-x-framework/api/app-installations';
import { AppPage, type AppHost } from './app-page';
import { AppsGate } from './components/apps-gate';
import { BrowseHeader } from './components/browse-header';
import { BROWSE_ROUTE, authorizeRoute } from './lib/routes';

/**
 * Browse without a marketplace, reached from Apps; its breadcrumb leads back there. The site's
 * config sets no marketplace up, so there are no apps to list.
 */
export const AppsBrowse: React.FC = () => (
  <Box className="size-full" data-testid="apps-browse-page">
    <BrowseHeader />
    <Container className="px-(--page-gutter) pb-16" size="page">
      <EmptyIndicator
        description="Apps you can install will show up here."
        title="No apps to browse yet"
      >
        <LucideIcon.LayoutGrid />
      </EmptyIndicator>
    </Container>
  </Box>
);

/**
 * Opens Admin's approval page for the app at `manifestUrl` in a new tab, as an OAuth sign-in
 * would. The request comes from the marketplace's frame, so a browser may block the tab; the page
 * then opens in this tab instead, and leads back to Browse. The marketplace learns the app is
 * installed when the publisher comes back to it.
 */
function useOpenAuthorize(): (manifestUrl: string) => boolean {
  const navigate = useNavigate();
  return (manifestUrl) => {
    const url = new URL(window.location.href);
    url.hash = authorizeRoute(manifestUrl);
    if (!window.open(url, '_blank')) {
      navigate(authorizeRoute(manifestUrl));
    }
    return true;
  };
}

/**
 * Reads the installations again when the publisher comes back to this tab, as after approving an
 * app in the tab the marketplace opened, so the sidebar lists it.
 */
function useInstallationsOnReturn() {
  const queryClient = useQueryClient();
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void queryClient.invalidateQueries({ queryKey: [appInstallationsDataType] });
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [queryClient]);
}

/**
 * `/apps/browse/*`: the marketplace, the app the site's config sets up in its `marketplace`
 * slot. It's part of Admin, so it has no footer, and it alone can ask Admin to install an app.
 * The rest of the path is the marketplace's own route, such as an app's listing.
 */
const Marketplace: React.FC = () => {
  const { mutateAsync: start } = useStartSlotSession();
  const openInstall = useOpenAuthorize();
  useInstallationsOnReturn();
  const host: AppHost = {
    adminRoute: BROWSE_ROUTE,
    start: () => start('marketplace'),
    footer: false,
    openInstall,
    nothingToOpen: <AppsBrowse />,
  };
  return <AppPage host={host} />;
};

const Browse: React.FC = () => (
  <AppsGate>
    <Marketplace />
  </AppsGate>
);

export default Browse;
