import { defineService } from '#support/service';
import type { SiteDependencies } from '../../../site-dependencies';
import { SigningKeyService } from './signing-key-service';

export type { SigningKeyProvider, SigningKeyPurpose } from './signing-key-service';

// Runs after settings init so the key rows exist. Building the service reads nothing; `start`
// advances any rotation that's due, and boot awaits it before anything signs or publishes a key.
// Boot hands the jobs service to `service.scheduleCheckJob` once background jobs can run.
export default defineService('Signing keys', {
  create: ({ logging }: Pick<SiteDependencies, 'logging'>) => {
    const settingsCache = require('../../../shared/settings-cache');
    const models = require('../../models');
    return new SigningKeyService({
      settingsCache,
      Settings: models.Settings,
      transaction: (fn) => models.Base.transaction(fn),
      logging,
    });
  },
  start: (service) => service.check(),
});
