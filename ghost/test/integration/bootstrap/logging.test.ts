import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ghostRoot = path.join(__dirname, '../../..');
const fixture = path.join(ghostRoot, 'test/utils/fixtures/logging-composition.ts');

// Each case runs in a fresh process: the logger is per thread and lives on
// globalThis, so only a new process shows what bootstrap does on a cold start.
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

describe('Bootstrap logging composition', function () {
  it('gives legacy imports and the export requests service one logger, and the same one on a repeat boot', function () {
    const result = compose();

    assert.equal(result.builtBeforeBoot, false);
    assert.equal(result.repeated, true);
    assert.equal(result.legacyIsProvided, true);
    assert.equal(result.serviceLogged, true);

    // The logger is configured from loggingrc, as the legacy import built it.
    const { loggingrc, logger } = result;
    assert.equal(logger.env, loggingrc.env);
    assert.equal(logger.domain, loggingrc.domain);
    assert.equal(logger.path, loggingrc.path.replace(/\/?$/, '/'));
    assert.equal(logger.level, loggingrc.level);
    assert.deepEqual(logger.transports, loggingrc.transports);
    assert.deepEqual(logger.rotation, loggingrc.rotation);
    assert.deepEqual(logger.metadata, loggingrc.metadata);
    assert.ok(logger.metadata.version);

    // Metrics still reads its configuration from loggingrc.
    assert.deepEqual(result.metricsMetadata, loggingrc.metrics.metadata);
  });

  it('makes boot fail when an early legacy import built the logger first', function () {
    const result = compose('early');

    assert.equal(result.builtBeforeBoot, true);
    assert.match(
      result.rejectedEarly,
      /^IncorrectUsageError: Something loaded @tryghost\/logging before boot provided the logger/,
    );
    // The early logger is left in place, not replaced.
    assert.equal(result.legacyStillEarly, true);
  });
});
