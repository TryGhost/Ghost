import { defineService } from '#support/service';
import type { SiteDependencies } from '../../../site-dependencies';
import type { JobsService } from '../jobs-service/jobs-service';
import CheckSigningKeysJob from './check-signing-keys-job';
import { SigningKeyService } from './signing-key-service';

export type { SigningKeyProvider, SigningKeyPurpose } from './signing-key-service';

let jobs: JobsService | undefined;
let scheduled = false;
// Set by create. schedule() logs only once the service exists, so create has set it by then.
let logger: SiteDependencies['logging'];

// Transitional: exists until boot stops scheduling the check through extras.
// Delete when no caller uses scheduleCheckJob through the root.
const extras = { scheduleCheckJob };

// Runs after settings init so the key rows exist. Building the service reads nothing; `start`
// advances any rotation that's due, and boot awaits it before anything signs or publishes a key.
const signingKeys = defineService(
  'Signing keys',
  {
    create: ({ logging }: Pick<SiteDependencies, 'logging'>) => {
      logger = logging;
      const settingsCache = require('../../../shared/settings-cache');
      const models = require('../../models');
      return new SigningKeyService({
        settingsCache,
        Settings: models.Settings,
        transaction: (fn) => models.Base.transaction(fn),
        logging,
        onRotationStarted: schedule,
      });
    },
    start: (service) => service.check(),
  },
  extras,
);

export default signingKeys;

async function scheduleCheckJob(jobsService: JobsService): Promise<void> {
  jobs = jobsService;

  // Nothing to advance until a key is rotated
  if (signingKeys.service.isRotating()) {
    await schedule();
  }
}

// Before background services start there's no jobs service yet; scheduleCheckJob covers boot
async function schedule(): Promise<void> {
  if (scheduled || !jobs) {
    return;
  }

  // Random minute so a fleet of sites doesn't check at once
  const cron = `${Math.floor(Math.random() * 60)} ${Math.floor(Math.random() * 60)} * * * *`;
  logger.info(`[Background Job] check-signing-keys scheduled at ${cron}`);
  await jobs.scheduleRecurring(new CheckSigningKeysJob(), { cron });
  scheduled = true;
}
