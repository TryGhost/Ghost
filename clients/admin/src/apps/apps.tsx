import React, { useState } from 'react';
import AppsList from './components/apps-list';
import { AppsGate } from './components/apps-gate';
import { UninstallDialog } from './components/uninstall-dialog';
import { Badge, Button, EmptyIndicator, LoadingIndicator } from '@tryghost/shade/components';
import { Box, Container } from '@tryghost/shade/primitives';
import { ListPage } from '@tryghost/shade/page-templates';
import { LucideIcon } from '@tryghost/shade/utils';
import { PageHeader } from '@tryghost/shade/patterns';
import { Link } from '@tryghost/admin-x-framework';
import type { AppInstallation } from '@tryghost/admin-x-framework/api/app-installations';
import { getErrorMessage } from '@tryghost/admin-x-framework/errors';
import { BROWSE_ROUTE } from './lib/routes';
import { useInstalledApps } from './lib/use-app-pins';
import { useHasMarketplace } from './lib/use-marketplace';

/** Fills the page with what it's given in the middle: a state the list can't show yet. */
const Centered: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex flex-1 items-center justify-center py-16">{children}</div>
);

/**
 * The site's apps, and where the install flow lands. On a site with a marketplace, Browse is a
 * link away: from the empty state until something is installed, then from the header.
 */
export const AppsListing: React.FC = () => {
  const { installations, isLoading, error, pins } = useInstalledApps();
  const hasMarketplace = useHasMarketplace();
  const [uninstalling, setUninstalling] = useState<AppInstallation | null>(null);

  let body: React.ReactNode;
  if (error) {
    body = (
      <Centered>
        <EmptyIndicator
          description={getErrorMessage(error, 'Something went wrong. Please try again.')}
          title="Couldn’t load apps"
        >
          <LucideIcon.LayoutGrid />
        </EmptyIndicator>
      </Centered>
    );
  } else if (isLoading) {
    body = (
      <Centered>
        <LoadingIndicator size="md" />
      </Centered>
    );
  } else if (installations.length) {
    body = (
      <AppsList
        installations={installations}
        pins={pins.isLoaded ? pins : undefined}
        onUninstall={setUninstalling}
      />
    );
  } else {
    body = (
      <Centered>
        <EmptyIndicator
          actions={
            hasMarketplace && (
              <Button variant="outline" asChild>
                <Link to={BROWSE_ROUTE}>Browse apps</Link>
              </Button>
            )
          }
          description="Apps you install show up here."
          title="No apps yet"
        >
          <LucideIcon.LayoutGrid />
        </EmptyIndicator>
      </Centered>
    );
  }

  return (
    <Box className="size-full">
      <Container className="relative flex h-full flex-col" size="page">
        <ListPage data-testid="apps-page">
          <ListPage.Header>
            <PageHeader blurredBackground={false} sticky={false}>
              <PageHeader.Left>
                <PageHeader.Title>
                  <span className="inline-flex items-baseline gap-2">
                    Apps
                    <Badge variant="secondary">Beta</Badge>
                  </span>
                </PageHeader.Title>
              </PageHeader.Left>
              {/* Until something is installed, the empty state leads to Browse instead */}
              {hasMarketplace && installations.length > 0 && (
                <PageHeader.Actions>
                  <PageHeader.ActionGroup>
                    <PageHeader.Action label="Browse apps" asChild>
                      <Link to={BROWSE_ROUTE}>
                        Browse apps
                        <LucideIcon.ArrowRight />
                      </Link>
                    </PageHeader.Action>
                  </PageHeader.ActionGroup>
                </PageHeader.Actions>
              )}
            </PageHeader>
          </ListPage.Header>
          <ListPage.Body className="flex flex-col">{body}</ListPage.Body>
        </ListPage>
      </Container>
      <UninstallDialog installation={uninstalling} onClose={() => setUninstalling(null)} />
    </Box>
  );
};

const Apps: React.FC = () => (
  <AppsGate>
    <AppsListing />
  </AppsGate>
);

export default Apps;
