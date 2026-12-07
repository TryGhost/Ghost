import logging from '@tryghost/logging';
import type { JobsService } from '../../jobs-service/jobs-service';
import CleanPendingCheckoutsJob from './clean-pending-checkouts-job';

let scheduled = false;

/** At a random time before 06:00, so sites don't all clean up at once. */
export async function schedulePendingCheckoutsCleanupJob(jobsService: JobsService): Promise<void> {
  if (scheduled) {
    return;
  }
  const cron = `${Math.floor(Math.random() * 60)} ${Math.floor(Math.random() * 60)} ${Math.floor(Math.random() * 6)} * * *`;
  logging.info(`[Background Job] clean-pending-checkouts scheduled at ${cron}`);
  await jobsService.scheduleRecurring(new CleanPendingCheckoutsJob(), { cron });
  scheduled = true;
}
