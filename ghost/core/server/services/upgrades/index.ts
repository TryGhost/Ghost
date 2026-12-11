import { defineService } from '#support/service';
import type { SiteDependencies } from '../../../site-dependencies';
import { UpgradeService } from './upgrade-service';

// The adapter is resolved per call, so construction never contacts the host.
export default defineService(
  'Upgrades',
  ({ adapterManager, logging }: Pick<SiteDependencies, 'adapterManager' | 'logging'>) =>
    new UpgradeService({
      getAdapter: () => adapterManager.getAdapter('upgrade'),
      logError: (error) => logging.error(error),
    }),
);
