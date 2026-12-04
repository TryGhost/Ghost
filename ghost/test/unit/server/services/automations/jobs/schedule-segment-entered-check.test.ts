import assert from 'node:assert/strict';
import sinon from 'sinon';
import { afterEach, beforeEach, describe, it } from 'vitest';
import logging from '@tryghost/logging';
import { scheduleSegmentEnteredCheckJob } from '../../../../../../core/server/services/automations/jobs';
import SegmentEnteredCheckJob from '../../../../../../core/server/services/automations/jobs/segment-entered-check-job';

describe('automations jobs: segment entered check scheduling', function () {
  let jobsService: { scheduleRecurring: sinon.SinonStub };

  beforeEach(function () {
    jobsService = { scheduleRecurring: sinon.stub().resolves() };
    sinon.stub(logging, 'info');
  });

  afterEach(function () {
    sinon.restore();
  });

  it('schedules a single daily segment-entered-check job at a random time', async function () {
    await scheduleSegmentEnteredCheckJob(jobsService);
    await scheduleSegmentEnteredCheckJob(jobsService);

    assert.ok(jobsService.scheduleRecurring.calledOnce);
    const [job, schedule] = jobsService.scheduleRecurring.firstCall.args;
    assert.ok(job instanceof SegmentEnteredCheckJob);
    const match = schedule.cron.match(/^(\d{1,2}) (\d{1,2}) (\d{1,2}) \* \* \*$/);
    assert.ok(match, `a daily cron, got ${schedule.cron}`);
    assert.ok(Number(match[1]) < 60 && Number(match[2]) < 60 && Number(match[3]) < 24);
  });
});
