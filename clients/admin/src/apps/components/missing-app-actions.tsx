import React from 'react';
import { Link } from '@tryghost/admin-x-framework';
import { useBrowseAppInstallations } from '@tryghost/admin-x-framework/api/app-installations';
import { Button } from '@tryghost/shade/components';
import { BROWSE_ROUTE } from '@/apps/lib/routes';

export const MissingAppActions: React.FC<{
  appId?: string;
  onIgnore: () => void;
}> = ({ appId, onIgnore }) => {
  const { data } = useBrowseAppInstallations({ defaultErrorHandler: false, refetchOnMount: false });
  return (
    <>
      {data?.meta?.marketplace && appId && (
        <Button asChild>
          <Link to={`${BROWSE_ROUTE}?listing=${encodeURIComponent(appId)}`}>
            View in Marketplace
          </Link>
        </Button>
      )}
      <Button variant="outline" onClick={onIgnore}>
        Ignore
      </Button>
    </>
  );
};
