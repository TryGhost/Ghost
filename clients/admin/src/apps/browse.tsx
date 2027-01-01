import React, { useEffect } from 'react';
import { apiErrorOf } from './lib/install-failure';
import { reportAppsError } from './lib/report-error';
import { useQuery } from '@tanstack/react-query';
import { Navigate, useSearchParams } from '@tryghost/admin-x-framework';
import {
  useBrowseAppInstallations,
  useProvisionMarketplace,
} from '@tryghost/admin-x-framework/api/app-installations';
import { AppManifestSchema } from '@tryghost/app-contracts/manifest';
import { Button, EmptyIndicator, LoadingIndicator } from '@tryghost/shade/components';
import { LucideIcon } from '@tryghost/shade/utils';
import { AppsGate } from './components/apps-gate';
import { appRoute } from './lib/routes';

const AppsBrowse: React.FC = () => {
  const [params] = useSearchParams();
  const listing = AppManifestSchema.shape.id.safeParse(params.get('listing')).data;
  const { data, isError, error, refetch } = useBrowseAppInstallations({
    defaultErrorHandler: false,
  });
  const { mutateAsync: provision } = useProvisionMarketplace();
  // As with session start, share one attempt across renders and forget it when the page closes.
  const marketplace = useQuery({
    queryKey: ['provision-marketplace'],
    enabled: data?.meta?.marketplace === true,
    queryFn: async () => {
      const result = await provision('marketplace');
      const installation = result.app_installations[0];
      if (installation?.provider?.placement !== 'marketplace' || installation.status !== 'active') {
        throw new Error('Marketplace unavailable');
      }
      return installation;
    },
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const failure = marketplace.error ?? error;
  const code = apiErrorOf(failure)?.code;
  useEffect(() => {
    if (failure) {
      reportAppsError(failure);
    }
  }, [failure]);
  if (data && !data.meta?.marketplace) {
    return <Navigate to="/apps" replace />;
  }
  if (marketplace.data) {
    const path = listing ? `/#/${encodeURIComponent(listing)}` : '';
    return <Navigate to={appRoute(marketplace.data.id) + path} replace />;
  }
  return (
    <div className="flex flex-1 items-center justify-center py-16" data-testid="apps-browse-page">
      {marketplace.isError || isError ? (
        <EmptyIndicator
          actions={
            <Button
              variant="outline"
              onClick={() => {
                void (isError ? refetch() : marketplace.refetch());
              }}
            >
              Retry
            </Button>
          }
          description={
            code === 'APP_MARKETPLACE_MANUAL_INSTALL'
              ? 'Marketplace was installed manually. Uninstall that copy in Apps, then open Browse again.'
              : code === 'APP_ALREADY_INSTALLED'
                ? 'The configured Marketplace differs from the installed provider. Contact your site operator.'
                : undefined
          }
          title="Couldn’t open Marketplace"
        >
          <LucideIcon.LayoutGrid />
        </EmptyIndicator>
      ) : (
        <LoadingIndicator size="md" />
      )}
    </div>
  );
};

const Browse: React.FC = () => (
  <AppsGate>
    <AppsBrowse />
  </AppsGate>
);

export default Browse;
