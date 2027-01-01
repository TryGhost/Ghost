import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { Job } from '../../../../../../core/server/services/jobs-service/job';
import { SegmentEnteredCheckJob } from '../../../../../../core/server/services/automations/jobs/segment-entered-check-job';

describe('SegmentEnteredCheckJob', function () {
  it('has a stable type', function () {
    assert.equal(SegmentEnteredCheckJob.type, 'segment-entered-check');
  });

  it('is a job', function () {
    assert.ok(new SegmentEnteredCheckJob() instanceof Job);
  });

  it('has an empty, serialisable payload', function () {
    const job = new SegmentEnteredCheckJob();

    assert.equal(JSON.stringify(job), '{}');
    assert.deepEqual(JSON.parse(JSON.stringify(job)), {});
  });
});
