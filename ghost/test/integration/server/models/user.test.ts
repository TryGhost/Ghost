import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

describe('models/user', function () {
  it('loads before the models index', function () {
    assert.doesNotThrow(() => {
      execFileSync(
        process.execPath,
        ['--import', 'tsx', '-e', "require('./core/server/models/user')"],
        {
          cwd: path.join(__dirname, '../../../..'),
          stdio: 'pipe',
        },
      );
    });
  });
});
