import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ghostRoot = path.join(__dirname, '../../..');
const fixture = path.join(ghostRoot, 'test/utils/fixtures/metrics-composition.ts');
// Resolved from Ghost, so the fixture can also run from another package root.
const tsx = pathToFileURL(require.resolve('tsx', { paths: [ghostRoot] })).href;

// Each case runs in a fresh process: the metrics instance is per thread and
// lives on globalThis, so only a new process shows what bootstrap does on a
// cold start.
function compose(args: string[], cwd = ghostRoot) {
  const result = spawnSync(
    process.execPath,
    ['--conditions=source', `--import=${tsx}`, fixture, ...args],
    {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'testing' },
    },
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
    const result = compose([]);

    assert.equal(result.builtBeforeBoot, false);
    assert.equal(result.repeated, true);
    assert.equal(result.legacyIsProvided, true);
    assert.deepEqual(result.tracerShipped, ['ghost-spans']);

    assert.deepEqual(result.provided, compose(['reference']).provided);
    assert.deepEqual(result.provided.transports, []);
    assert.ok(result.provided.metadata.version);
  });

  it('builds a configured transport as the legacy import built it', function () {
    const result = compose(['transport']);

    assert.equal(result.legacyIsProvided, true);
    assert.deepEqual(result.provided, compose(['transport', 'reference']).provided);
    assert.deepEqual(result.provided.shippers, ['elasticsearch']);
    assert.equal(result.provided.metadata.siteId, 'site-1');
    assert.deepEqual(result.provided.batch, { size: 10, maxWaitMs: 5000, maxBufferSize: 100 });
  });

  describe('from another package root', function () {
    let root: string;

    beforeEach(function () {
      root = mkdtempSync(path.join(tmpdir(), 'metrics-root-'));
      writeFileSync(path.join(root, 'package.json'), '{"name": "other-root", "version": "1.0.0"}');
    });

    afterEach(function () {
      rmSync(root, { recursive: true, force: true });
    });

    it("builds from that root's loggingrc, as the legacy import did", function () {
      writeFileSync(
        path.join(root, 'loggingrc.js'),
        `module.exports = {
          domain: 'https://other.example/',
          elasticsearch: { host: 'http://127.0.0.1:9' },
          metrics: { transports: ['elasticsearch'], metadata: { siteId: 'other-root' } },
        };`,
      );

      const result = compose([], root);

      assert.equal(result.legacyIsProvided, true);
      assert.deepEqual(result.provided, compose(['reference'], root).provided);
      assert.equal(result.provided.domain, 'https://other.example/');
      assert.deepEqual(result.provided.shippers, ['elasticsearch']);
      assert.deepEqual(result.provided.metadata, { siteId: 'other-root' });
    });

    it('builds with no options when that root has no loggingrc, as the legacy import did', function () {
      const result = compose(['transport'], root);

      assert.equal(result.legacyIsProvided, true);
      assert.deepEqual(result.provided, compose(['transport', 'reference'], root).provided);
      // Metrics is not built from Ghost's config or ghost/loggingrc.js, which the
      // logger still reads in this process.
      assert.deepEqual(result.provided.transports, []);
      assert.deepEqual(result.provided.metadata, {});
    });
  });

  it('makes boot fail when an early legacy import built the instance first', function () {
    const result = compose(['early']);

    assert.equal(result.builtBeforeBoot, true);
    assert.match(
      result.rejectedEarly,
      /^IncorrectUsageError: Something loaded @tryghost\/metrics before boot provided metrics/,
    );
    // The early instance is left in place, not replaced.
    assert.equal(result.legacyStillEarly, true);
  });
});
