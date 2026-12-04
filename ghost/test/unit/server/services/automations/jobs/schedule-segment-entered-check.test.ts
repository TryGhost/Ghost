import assert from 'node:assert/strict';
import sinon from 'sinon';
import { afterEach, beforeEach, describe, it } from 'vitest';
import logging from '@tryghost/logging';
import {
  scheduleSegmentEnteredCheckJob,
  segmentEnteredCheckCron,
} from '../../../../../../core/server/services/automations/jobs';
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

  it('builds a cron that runs every interval, offset by a random time', function () {
    const random = sinon.stub();
    random.onCall(0).returns(0.5).onCall(1).returns(0.25).onCall(2).returns(0.99);

    assert.equal(segmentEnteredCheckCron(24, random), '30 15 23 * * *');
    random.resetBehavior();
    random.onCall(3).returns(0.5).onCall(4).returns(0.25).onCall(5).returns(0.99);
    assert.equal(segmentEnteredCheckCron(3, random), '30 15 2/3 * * *');
  });
});
