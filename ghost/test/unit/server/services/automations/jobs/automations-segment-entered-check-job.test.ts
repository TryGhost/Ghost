import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { AutomationsSegmentEnteredCheckJob } from '../../../../../../core/server/services/automations/jobs/automations-segment-entered-check-job';
import type { JobConstructor } from '../../../../../../core/server/services/jobs-service/job';

describe('AutomationsSegmentEnteredCheckJob', function () {
  it('round-trips an empty payload', function () {
    const JobClass: JobConstructor<
      AutomationsSegmentEnteredCheckJob,
      Record<string, never>
    > = AutomationsSegmentEnteredCheckJob;
    const payload = JSON.parse(JSON.stringify(new AutomationsSegmentEnteredCheckJob()));
    assert.deepEqual(payload, {});
    assert.deepEqual(new JobClass(payload), new AutomationsSegmentEnteredCheckJob());
  });
});
