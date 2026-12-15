import React from 'react';
import { Navigate, useLocation, useNavigate, useParams } from '@tryghost/admin-x-framework';
import { useBrowseAppInstallations } from '@tryghost/admin-x-framework/api/app-installations';
import { Button, EmptyIndicator, LoadingIndicator } from '@tryghost/shade/components';
import { LucideIcon } from '@tryghost/shade/utils';
import { AppsGate } from './components/apps-gate';
import { appRoute } from './lib/routes';

/**
 * Resolve a manifest ID after the calling frame has gone. Both active and suspended apps
 * go through the normal session check, including review of any changed permissions.
 */
const OpenById: React.FC = () => {
  const { appId } = useParams();
  const navigate = useNavigate();
  const state = useLocation().state as { fromApp?: boolean } | null;
  const { data, isFetching, isError } = useBrowseAppInstallations({
    refetchOnMount: 'always',
    defaultErrorHandler: false,
  });
  const installation = data?.app_installations.find(
    (item) => item.app_id === appId && item.status !== 'uninstalled',
  );
  if (!isFetching && !isError && installation) {
    return <Navigate to={appRoute(installation.id)} replace />;
  }

  const ignore = () => (state?.fromApp ? navigate(-1) : navigate('/apps', { replace: true }));
  return (
    <div className="flex flex-1 items-center justify-center py-16">
      {isFetching ? (
        <LoadingIndicator size="md" />
      ) : (
        <EmptyIndicator
          actions={<Button onClick={ignore}>Ignore</Button>}
          title={isError ? 'Couldn’t load apps' : 'This app isn’t installed'}
        >
          <LucideIcon.LayoutGrid />
        </EmptyIndicator>
      )}
    </div>
  );
};

const AppOpen: React.FC = () => (
  <AppsGate>
    <OpenById />
  </AppsGate>
);

export default AppOpen;
