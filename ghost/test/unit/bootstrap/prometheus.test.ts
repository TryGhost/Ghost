import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ghostRoot = path.join(__dirname, '../../..');
const fixture = path.join(ghostRoot, 'test/utils/fixtures/prometheus-composition.ts');
const tsx = pathToFileURL(require.resolve('tsx', { paths: [ghostRoot] })).href;

// Each case runs in a fresh process: the client lives on globalThis and
// registers its metrics in prom-client's global registry, so only a new
// process starts without one and leaves no client behind for other tests.
function compose(order: 'off-then-on' | 'on-then-off') {
  const result = spawnSync(
    process.execPath,
    ['--conditions=source', `--import=${tsx}`, fixture, order],
    {
      cwd: ghostRoot,
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'testing' },
    },
  );
  const error = result.stderr
    .split('\n')
    .filter((line) => !/^\s+at /.test(line))
    .join('\n');
  assert.equal(result.status, 0, `Composition failed:\n${error}`);
  return JSON.parse(result.stdout.trim().split('\n').at(-1)!);
}

describe('Bootstrap Prometheus client', function () {
  it('returns null while prometheus:enabled is off, then builds one client from prometheus:pushgateway', function () {
    const result = compose('off-then-on');

    // Calls with the flag off, on, on.
    assert.deepEqual(result.calls, [null, 0, 0]);
    assert.deepEqual(result.config, {
      pushgateway: { enabled: false, url: 'http://pushgateway.test:9091', jobName: 'ghost-test' },
    });
    // init() ran: the default metrics are registered.
    assert.equal(result.defaultMetricsRegistered, true);
  });

  it('returns null when prometheus:enabled is turned off after it built the client, and the same client once it is on again', function () {
    const result = compose('on-then-off');

    // Calls with the flag on, off, on.
    assert.deepEqual(result.calls, [0, null, 0]);
  });

  it('gives a second copy of the module the same client without registering its metrics again', function () {
    const result = compose('on-then-off');

    assert.equal(result.secondCopyIsNewModule, true);
    assert.equal(result.secondCopyError, null);
    assert.equal(result.secondCopyCall, 0);
    assert.equal(result.metricsRegisteredAgain, false);
  });
});
