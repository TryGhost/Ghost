import assert from 'node:assert/strict';
import sinon from 'sinon';
import { describe, it, beforeEach, afterEach } from 'vitest';
import logging from '@tryghost/logging';

// require, not import: these must resolve to the same CommonJS module instances
// that core/server/services/update-check/index.js loads, so the scheduled job is
// instanceof the class below.
const config = require('../../../../../core/shared/config');
const updateCheck = require('../../../../../core/server/services/update-check');
const UpdateCheckJob =
  require('../../../../../core/server/services/update-check/jobs/update-check-job').default;
const UpdateCheckService = require('../../../../../core/server/services/update-check/update-check-service');

describe('update-check scheduling', function () {
  let jobsService: { scheduleRecurring: sinon.SinonStub; dispatch: sinon.SinonStub };
  let loggingInfo: sinon.SinonStub;

  beforeEach(function () {
    jobsService = {
      scheduleRecurring: sinon.stub().resolves(),
      dispatch: sinon.stub().resolves(),
    };
    loggingInfo = sinon.stub(logging, 'info');
  });

  afterEach(function () {
    sinon.restore();
  });

  it('schedules a daily update-check job at a random time of day', async function () {
    await updateCheck.scheduleJobs(jobsService);

    assert.ok(jobsService.scheduleRecurring.calledOnce);
    const [job, schedule] = jobsService.scheduleRecurring.firstCall.args;
    assert.ok(job instanceof UpdateCheckJob);
    assert.match(
      schedule.cron,
      /^\d{1,2} \d{1,2} (1?\d|2[0-3]) \* \* \*$/,
      'a random daily cron spread across the full 24 hours',
    );
    assert.ok(
      loggingInfo.calledWith(`[Background Job] update-check scheduled at ${schedule.cron}`),
      'the scheduled log line is preserved verbatim',
    );
    assert.ok(
      jobsService.dispatch.notCalled,
      'no boot run is dispatched unless updateCheck:forceUpdate is set',
    );
  });

  it('also dispatches a one-off boot run when updateCheck:forceUpdate is set', async function () {
    sinon.stub(config, 'get').callThrough().withArgs('updateCheck:forceUpdate').returns(true);

    await updateCheck.scheduleJobs(jobsService);

    assert.ok(jobsService.scheduleRecurring.calledOnce, 'the recurring job is still scheduled');
    assert.ok(jobsService.dispatch.calledOnce);
    const [job] = jobsService.dispatch.firstCall.args;
    assert.ok(job instanceof UpdateCheckJob);
    assert.ok(
      loggingInfo.calledWith('[Background Job] update-check boot run queued'),
      'the boot dispatch is logged',
    );
  });

  it('schedules nothing when updateCheck:enabled is false, even with forceUpdate', async function () {
    const get = sinon.stub(config, 'get').callThrough();
    get.withArgs('updateCheck:enabled').returns(false);
    get.withArgs('updateCheck:forceUpdate').returns(true);

    await updateCheck.scheduleJobs(jobsService);

    assert.ok(jobsService.scheduleRecurring.notCalled, 'no recurring job is scheduled');
    assert.ok(jobsService.dispatch.notCalled, 'no boot run is dispatched');
    assert.ok(
      loggingInfo.calledWith(
        '[Background Job] update-check disabled (updateCheck:enabled is false)',
      ),
      'the skip is logged',
    );
  });

  it('does not run a check when updateCheck:enabled is false, even with forceUpdate', async function () {
    sinon.stub(config, 'get').callThrough().withArgs('updateCheck:enabled').returns(false);
    const check = sinon.stub(UpdateCheckService.prototype, 'check').resolves();

    // A job scheduled before the setting changed (or replayed after a restart)
    // must still be a no-op.
    await updateCheck({ forceUpdate: true, rethrowErrors: true });

    assert.ok(check.notCalled);
  });
});
