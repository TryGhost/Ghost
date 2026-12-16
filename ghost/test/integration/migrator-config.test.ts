import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ghostRoot = path.join(__dirname, '../..');

describe('MigratorConfig', function () {
  it('loads the way the knex-migrator scripts run it', function () {
    // The root scripts preload tsx with the source condition.
    const output = execFileSync(
      process.execPath,
      [
        '--conditions=source',
        '--import=tsx',
        '-e',
        "const c = require('knex-migrator/lib/utils').loadConfig({knexMigratorFilePath: '.'}); console.log(JSON.stringify(Object.keys(c)))",
      ],
      { cwd: ghostRoot, stdio: 'pipe', encoding: 'utf8' },
    );

    assert.deepEqual(JSON.parse(output.trim().split('\n').at(-1)!), [
      'currentVersion',
      'nextVersion',
      'database',
      'migrationPath',
    ]);
  });
});
