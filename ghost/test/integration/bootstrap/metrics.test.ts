import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
  // Started once, by the first case that compares against this start in ghost/.
  let fromGhost: ReturnType<typeof compose> | undefined;
  function composeFromGhost() {
    fromGhost ??= compose(['transport']);
    return fromGhost;
  }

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
    const result = composeFromGhost();

    assert.equal(result.legacyIsProvided, true);
    assert.deepEqual(result.provided, compose(['transport', 'reference']).provided);
    assert.deepEqual(result.provided.shippers, ['elasticsearch']);
    assert.equal(result.provided.metadata.siteId, 'site-1');
    assert.deepEqual(result.provided.batch, { size: 10, maxWaitMs: 5000, maxBufferSize: 100 });
  });

  it("builds the same instance when Ghost starts through an install directory's current link", function () {
    // Ghost-CLI starts Ghost from an install directory whose `current` link
    // points at the release.
    const install = mkdtempSync(path.join(tmpdir(), 'metrics-install-'));
    try {
      symlinkSync(ghostRoot, path.join(install, 'current'), 'dir');

      const result = compose(['transport'], install);

      assert.equal(result.legacyIsProvided, true);
      assert.deepEqual(result.provided, compose(['transport', 'reference'], install).provided);
      assert.deepEqual(result.provided, composeFromGhost().provided);
    } finally {
      rmSync(install, { recursive: true, force: true });
    }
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

    // ghost/loggingrc.js, as the logger is, whatever the process root holds.
    // Only `metadata.version` differs from a start in ghost/: @tryghost/version
    // reads the process root's package.json.
    function assertBuiltFromGhostLoggingrc(provided: { metadata: { version?: string } }) {
      const expected = composeFromGhost().provided;
      assert.equal(provided.metadata.version, '1.0.0');
      assert.deepEqual(
        { ...provided, metadata: { ...provided.metadata, version: undefined } },
        { ...expected, metadata: { ...expected.metadata, version: undefined } },
      );
    }

    it("builds from ghost/loggingrc.js, not that root's loggingrc", function () {
      writeFileSync(
        path.join(root, 'loggingrc.js'),
        `module.exports = {
          domain: 'https://other.example/',
          elasticsearch: { host: 'http://127.0.0.1:9' },
          metrics: { transports: ['elasticsearch'], metadata: { siteId: 'other-root' } },
        };`,
      );

      const result = compose(['transport'], root);

      assert.equal(result.legacyIsProvided, true);
      assertBuiltFromGhostLoggingrc(result.provided);
      // @tryghost/metrics on its own builds from that root's loggingrc.
      assert.equal(
        compose(['transport', 'reference'], root).provided.domain,
        'https://other.example/',
      );
    });

    it('builds from ghost/loggingrc.js when that root has no loggingrc', function () {
      const result = compose(['transport'], root);

      assert.equal(result.legacyIsProvided, true);
      assertBuiltFromGhostLoggingrc(result.provided);
      // @tryghost/metrics on its own builds with no options.
      assert.deepEqual(compose(['transport', 'reference'], root).provided.transports, []);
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
