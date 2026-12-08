import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { Job } from '../../../../../../core/server/services/jobs-service/job';
import CleanPendingCheckoutsJob from '../../../../../../core/server/services/stripe/jobs/clean-pending-checkouts-job';

describe('CleanPendingCheckoutsJob', function () {
  it('has a stable type', function () {
    assert.equal(CleanPendingCheckoutsJob.type, 'clean-pending-checkouts');
  });

  it('is a job', function () {
    assert.ok(new CleanPendingCheckoutsJob() instanceof Job);
  });

  it('has an empty, serialisable payload', function () {
    const job = new CleanPendingCheckoutsJob();

    assert.equal(JSON.stringify(job), '{}');
    assert.deepEqual(JSON.parse(JSON.stringify(job)), {});
  });
});
