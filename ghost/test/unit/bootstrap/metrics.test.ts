import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ghostRoot = path.join(__dirname, '../../..');
const fixture = path.join(ghostRoot, 'test/utils/fixtures/metrics-composition.ts');

// Each case runs in a fresh process: the metrics instance is per thread and
// lives on globalThis, so only a new process shows what bootstrap does on a
// cold start.
function compose(...args: string[]) {
  const result = spawnSync(
    process.execPath,
    ['--conditions=source', '--import=tsx', fixture, ...args],
    { cwd: ghostRoot, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'testing' } },
  );
  // Stack frames are left out: Vitest tries to load source maps for them.
  const error = result.stderr
    .split('\n')
    .filter((line) => !/^\s+at /.test(line))
    .join('\n');
  assert.equal(result.status, 0, `Composition failed:\n${error}`);
  return JSON.parse(result.stdout.trim().split('\n').at(-1)!);
}

describe('Bootstrap metrics composition', function () {
  it('gives legacy imports and the tracer one instance, configured as the legacy import built it', function () {
    const result = compose();

    assert.equal(result.builtBeforeBoot, false);
    assert.equal(result.repeated, true);
    assert.equal(result.legacyIsProvided, true);
    assert.deepEqual(result.tracerShipped, ['ghost-spans']);

    assert.deepEqual(result.provided, result.reference);
    assert.deepEqual(result.provided.transports, []);
    assert.ok(result.provided.metadata.version);
  });

  it('builds a configured transport as the legacy import built it', function () {
    const result = compose('transport');

    assert.equal(result.legacyIsProvided, true);
    assert.deepEqual(result.provided, result.reference);
    assert.deepEqual(result.provided.shippers, ['elasticsearch']);
    assert.equal(result.provided.metadata.siteId, 'site-1');
    assert.deepEqual(result.provided.batch, { size: 10, maxWaitMs: 5000, maxBufferSize: 100 });
  });

  it('makes boot fail when an early legacy import built the instance first', function () {
    const result = compose('early');

    assert.equal(result.builtBeforeBoot, true);
    assert.match(
      result.rejectedEarly,
      /^IncorrectUsageError: Something loaded @tryghost\/metrics before boot provided metrics/,
    );
    // The early instance is left in place, not replaced.
    assert.equal(result.legacyStillEarly, true);
  });
});
