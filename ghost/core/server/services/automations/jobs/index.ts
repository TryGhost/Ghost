import logging from '@tryghost/logging';
import type { JobsService } from '../../jobs-service/jobs-service';
import SegmentEnteredCheckJob from './segment-entered-check-job';

let hasScheduled = false;

const randomBelow = (max: number) => Math.floor(Math.random() * max);

/** Checks segments once a day, at a random time so sites don't all check at once. */
export async function scheduleSegmentEnteredCheckJob(
  jobsService: Pick<JobsService, 'scheduleRecurring'>,
): Promise<void> {
  if (hasScheduled) {
    return;
  }

  const cron = `${randomBelow(60)} ${randomBelow(60)} ${randomBelow(24)} * * *`;
  logging.info(`[Background Job] ${SegmentEnteredCheckJob.type} scheduled at ${cron}`);
  await jobsService.scheduleRecurring(new SegmentEnteredCheckJob(), { cron });

  hasScheduled = true;
}
