const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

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
