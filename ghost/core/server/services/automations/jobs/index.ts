import logging from '@tryghost/logging';
import type { JobsService } from '../../jobs-service/jobs-service';
import { SEGMENT_ENTERED_CHECK_INTERVAL_HOURS } from '../constants';
import SegmentEnteredCheckJob from './segment-entered-check-job';

let hasScheduled = false;

/**
 * A cron that runs every `intervalHours`, which must divide 24, at a random minute and second
 * and from a random hour, so sites don't all check their segments at once.
 */
export function segmentEnteredCheckCron(
  intervalHours: number,
  random: () => number = Math.random,
): string {
  const second = Math.floor(random() * 60);
  const minute = Math.floor(random() * 60);
  const hour = Math.floor(random() * intervalHours);
  const hours = intervalHours === 24 ? `${hour}` : `${hour}/${intervalHours}`;
  return `${second} ${minute} ${hours} * * *`;
}

export async function scheduleSegmentEnteredCheckJob(
  jobsService: Pick<JobsService, 'scheduleRecurring'>,
): Promise<void> {
  if (hasScheduled) {
    return;
  }

  const cron = segmentEnteredCheckCron(SEGMENT_ENTERED_CHECK_INTERVAL_HOURS);
  logging.info(`[Background Job] ${SegmentEnteredCheckJob.type} scheduled at ${cron}`);
  await jobsService.scheduleRecurring(new SegmentEnteredCheckJob(), { cron });

  hasScheduled = true;
}
