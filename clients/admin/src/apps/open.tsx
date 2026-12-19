import React from 'react';
import { Navigate, useParams } from '@tryghost/admin-x-framework';
import { useBrowseAppInstallations } from '@tryghost/admin-x-framework/api/app-installations';
import { Button, EmptyIndicator, LoadingIndicator } from '@tryghost/shade/components';
import { LucideIcon } from '@tryghost/shade/utils';
import { AppsGate } from './components/apps-gate';
import { MissingAppActions } from './components/missing-app-actions';
import { appRoute } from './lib/routes';
import { SessionAppsSchema, isDiscoverable } from './lib/session-apps';
import { useAppReturn } from './lib/use-app-return';

/**
 * Resolve a manifest ID after the calling frame has gone. Both active and suspended apps
 * go through the normal session check, including review of any changed permissions.
 */
const OpenById: React.FC = () => {
  const { appId } = useParams();
  const { fromApp, close } = useAppReturn();
  const { data, isFetching, isError } = useBrowseAppInstallations({
    refetchOnMount: 'always',
    defaultErrorHandler: false,
  });
  const parsed = SessionAppsSchema.safeParse(data);
  const installation = parsed.data?.app_installations.find(
    (item) => item.app_id === appId && isDiscoverable(item),
  );
  if (!isFetching && !isError && installation) {
    return (
      <Navigate state={{ fromApp, linkedAppId: appId }} to={appRoute(installation.id)} replace />
    );
  }

  return (
    <div className="flex flex-1 items-center justify-center py-16">
      {isFetching ? (
        <LoadingIndicator size="md" />
      ) : (
        <EmptyIndicator
          actions={
            isError || !parsed.success ? (
              <Button onClick={close}>Ignore</Button>
            ) : (
              <MissingAppActions appId={appId} onIgnore={close} />
            )
          }
          title={isError || !parsed.success ? 'Couldn’t load apps' : 'This app isn’t installed'}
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
