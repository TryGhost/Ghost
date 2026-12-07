import assert from 'node:assert/strict';
import { buildSignedJob } from '../../../../../core/server/adapters/scheduling/build-signed-job';

describe('buildSignedJob', function () {
  it('rejects invalid times with a clear error', function () {
    for (const time of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER,
      Number.MAX_VALUE,
      8_640_000_000_000_001,
    ]) {
      assert.throws(
        () =>
          buildSignedJob({
            apiUrl: 'https://example.com/ghost/api/admin',
            path: ['schedules', 'posts', 'abc/'],
            time,
            key: { id: 'kid', secret: 'aa'.repeat(32) },
          }),
        { name: 'IncorrectUsageError', context: 'schedules/posts/abc/' },
      );
    }
  });
});
