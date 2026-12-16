import React from 'react';
import { AppsGate } from './components/apps-gate';
import { AskAdmin } from './components/ask-admin';
import { InstallReview } from './components/review/install-review';
import { useNavigate, useSearchParams } from '@tryghost/admin-x-framework';

/**
 * The install link, `#/apps/install?manifest=<url>`. Every staff user can open it, so a
 * link sent to someone who can't install apps tells them who can.
 */
const AppInstall: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const manifestUrl = searchParams.get('manifest');

  return (
    <AppsGate denied={<AskAdmin onClose={() => navigate('/', { replace: true })} />}>
      {/* A screen per link, so nothing left from one app's review acts on another's. */}
      <InstallReview key={manifestUrl} manifestUrl={manifestUrl} />
    </AppsGate>
  );
};

export default AppInstall;
