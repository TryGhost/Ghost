import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ghostRoot = path.join(__dirname, '../../..');

describe('Legacy registry', function () {
  // A fresh process, so nothing is registered yet.
  it('throws when the adapter manager is read before boot registers it, including on load by code that captures it', function () {
    const script = `
      const read = (load) => { try { load(); return 'no error'; } catch (error) { return error.name + ': ' + error.message; } };
      process.stdout.write(JSON.stringify({
        accessor: read(() => require('./core/legacy-registry/adapter-manager').getAdapterManager()),
        capture: read(() => require('./core/server/api/endpoints/files')),
      }));
    `;
    const result = spawnSync(
      process.execPath,
      ['--conditions=source', '--import=tsx', '-e', script],
      { cwd: ghostRoot, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'testing' } },
    );
    assert.equal(result.status, 0, result.stderr);

    const message =
      'IncorrectUsageError: adapterManager used before boot registered it. Start Ghost through boot() in ghost/bootstrap; unit tests register it in ghost/test/utils/vitest-setup.ts.';
    assert.deepEqual(JSON.parse(result.stdout), { accessor: message, capture: message });
  });
});
