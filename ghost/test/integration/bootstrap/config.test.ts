import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ghostRoot = path.join(__dirname, '../../..');

// Runs in a fresh process, where config has not loaded yet: this test's own
// worker loaded config in its setup.
const script = `
const bootstrap = require('./bootstrap');
const loadedOnImport = Object.keys(require.cache).some((file) => file.includes('/core/shared/config/'));
const provided = bootstrap.composition.provideConfig();
const direct = require('./core/shared/config');
process.stdout.write(JSON.stringify({
  loadedOnImport,
  shared: provided === direct,
  repeated: bootstrap.composition.provideConfig() === provided,
  env: provided.get('env'),
}));
`;

describe('Bootstrap config', function () {
  it('returns the instance a direct import returns, and loads none when bootstrap is imported', function () {
    const result = spawnSync(
      process.execPath,
      ['--conditions=source', '--import=tsx', '-e', script],
      {
        cwd: ghostRoot,
        encoding: 'utf8',
        env: { ...process.env, NODE_ENV: 'testing' },
      },
    );
    assert.equal(result.status, 0, `Composition failed:\n${result.stderr}`);

    assert.deepEqual(JSON.parse(result.stdout.trim().split('\n').at(-1)!), {
      loadedOnImport: false,
      shared: true,
      repeated: true,
      env: 'testing',
    });
  });
});
