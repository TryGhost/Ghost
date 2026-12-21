// Vitest setup for the unit suite. Bootstraps the test environment and
// bridges the snapshot hook contract from @tryghost/express-test onto
// vitest's globals so it's exercised end-to-end.

import { styleText } from 'node:util';
import { beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import { isConsoleAllowed, resetConsoleAllowed } from './console-guard';

// Register tsx's CommonJS hook so test files (and the Ghost server code they
// pull in) can require() .ts sources. Scoping it here — rather than a global
// NODE_OPTIONS='--import tsx' — keeps the loader out of the sibling app
// projects under the unified `pnpm test:watch`, where it breaks their module
// resolution. Must run before any Ghost source is required below.
require('tsx/cjs');

// Register tsx's ESM hook too. tsx leaves a dynamic import() as a real ESM
// import, and Node's own loader does not try the .ts extension, so without
// this a lazy import('./file') fails with ERR_MODULE_NOT_FOUND in any file
// reached by require(). Dev (--import=tsx) already registers both hooks.
require('tsx/esm');

// Compile Ghost's own source as strict mode, so writes sloppy mode would drop
// silently fail the test instead. Must also run before any Ghost source is
// required. See ./strict-mode.ts.
require('./strict-mode').enableStrictMode();

process.env.NODE_ENV = process.env.NODE_ENV || 'testing';
process.env.WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || 'TEST_STRIPE_WEBHOOK_SECRET';

// Load Ghost's runtime overrides (nconf wiring, etc.). Ghost's testing
// config (core/shared/config/env/config.testing.json) supplies url and
// port 2369 by default, which matches the canonical port committed in
// snapshots — no per-worker session overrides needed.
require('../../core/server/overrides');

// Provide config, then the logger and metrics, through bootstrap, as boot
// does, before anything loads @tryghost/logging or @tryghost/metrics: test
// files and helpers still load them directly, and they must share boot's
// instances. Config is the instance a direct import returns.
// provideLogger() and provideMetrics() throw if they got there first; each
// later boot in this process gets the same instances back.
const { composition } = require('../../bootstrap');
composition.provideConfig();
composition.provideLogger();
composition.provideMetrics();

// Register the adapter manager in the legacy registry, as boot does, so tests that
// load Core files directly get the manager boot would register. Each later boot
// in this process registers the same manager again, which the registry allows.
// Transitional: exists until every recorded reader receives the instance as an argument.
// Delete when no reader needs this registration.
require('../../core/legacy-registry').registerAdapterManager(composition.provideAdapterManager());

// Start the shared modules and register their interfaces in the legacy registry, as
// boot's shared phase does, before each test file's own hooks, so code that
// checks a limit or sends an email gets the instances boot would register.
// Starting is asynchronous, so it runs in a hook; Core reads the registry when it
// uses an instance, not when it loads. Each later start, and each boot, loads
// the host's limits again into the same limit service and returns the same
// sender policy.
beforeAll(async () => {
  // Transitional: exists until every recorded reader receives the instance as an argument.
  // Delete when no reader needs this registration.
  require('../../core/legacy-registry').registerShared(await composition.startShared());
});

// Tests swap url config at runtime, so url-utils must read it live.
require('../../core/shared/url-utils').default.unfreeze();

// Load the snapshot bridge and the mock manager here, as this setup file is
// imported, rather than lazily inside the hooks below. Every unit test file
// runs those hooks, so each worker loads both on its first file either way;
// lazy loading only moved that cost into the first file's beforeAll. Hooks are
// bounded by hookTimeout (10s by default) but setup-file imports are not, and
// on a cold disk, such as a freshly started VM, this one-time load has run past
// 10s, failing that file with "Hook timed out" and every test in it skipped.
type SnapshotExports = {
  snapshotManager?: {
    setCurrentTest: (_info: { testPath?: string; testTitle: string }) => Promise<void>;
  };
  mochaHooks?: {
    beforeAll?: () => Promise<void>;
    afterEach?: () => Promise<void>;
    afterAll?: () => Promise<void>;
  };
};
const snapshotExports: SnapshotExports = require('@tryghost/express-test').snapshot;
const mockManager: { disableNetwork: () => void } = require('./e2e-framework-mock-manager');

// Console-output guard for the unit suite. The unit tier was cleaned to zero
// un-captured console.error/console.warn output; this locks that in by failing
// any passing test that emits one. Capture the real implementations at module
// load (before any test or Ghost source can swap them) so afterEach can always
// restore to the genuine console — never to a wrapper that would leak across
// files under the shared module registry.
/* eslint-disable no-console -- the guard owns console.error/warn by design */
const realConsoleError = console.error;
const realConsoleWarn = console.warn;
/* eslint-enable no-console */
let recordedConsoleError: unknown[][] = [];
let recordedConsoleWarn: unknown[][] = [];

// Vitest resolves packages with the `development` condition, so tests load
// Lexical's development build. When an editor is created, that build warns
// about every registered node class that inherits getType, clone, importJSON,
// exportJSON or decorate instead of declaring its own. Koenig's card nodes
// inherit them from generateDecoratorNode by design, so Ghost under
// NODE_ENV=development logs the same warnings. They don't change behaviour.
const LEXICAL_NODE_CONTRACT_WARNING =
  /^\w+ (must|should) implement (static )?"(getType|clone|importJSON|exportJSON|decorate)"/;

function isLexicalNodeContractWarning(args: unknown[]): boolean {
  return typeof args[0] === 'string' && LEXICAL_NODE_CONTRACT_WARNING.test(args[0]);
}

// Bridge @tryghost/express-test's mochaHooks contract onto vitest's
// globals. The hooks are plain async functions so they translate
// directly.
beforeAll(async () => {
  const { mochaHooks } = snapshotExports;
  if (mochaHooks?.beforeAll) {
    await mochaHooks.beforeAll();
  }
  mockManager.disableNetwork();
});

// Bridge jest-snapshot's per-test config. The mocha hook reads
// `this.currentTest`; vitest has no mocha `this`, so we derive the same
// testPath/testTitle from the vitest task. testTitle must exactly match
// mocha's `fullTitle()` (describe names + test name joined by spaces) or
// committed .snap keys won't resolve.
beforeEach(
  async (context: { task: { name: string; suite?: unknown; file?: { filepath?: string } } }) => {
    // Install recording shims over console.error/console.warn. They keep
    // passing runs quiet AND track calls. A test that installs its own
    // spy/stub (sinon.stub / vi.spyOn) shadows these, so its calls aren't
    // recorded here — that's the automatic exemption. Reset the per-test
    // allow flag and the recorded-call arrays first.
    resetConsoleAllowed();
    recordedConsoleError = [];
    recordedConsoleWarn = [];
    /* eslint-disable no-console -- the guard deliberately owns console.error/warn */
    console.error = (...args: unknown[]) => {
      recordedConsoleError.push(args);
    };
    console.warn = (...args: unknown[]) => {
      if (isLexicalNodeContractWarning(args)) {
        return;
      }
      recordedConsoleWarn.push(args);
    };
    /* eslint-enable no-console */

    const { snapshotManager } = snapshotExports;
    if (!snapshotManager) {
      return;
    }
    const titleParts: string[] = [];
    let node: { name?: string; suite?: unknown; filepath?: string } | undefined = context.task;
    // Walk task -> describe(s); stop at the file node (it has `filepath`).
    while (node && !node.filepath) {
      if (node.name) {
        titleParts.unshift(node.name);
      }
      node = node.suite as typeof node;
    }
    await snapshotManager.setCurrentTest({
      testPath: context.task.file?.filepath,
      testTitle: titleParts.join(' '),
    });
  },
);

afterEach(async () => {
  const domainEvents = require('@tryghost/domain-events');
  const timeout = setTimeout(() => {
    // eslint-disable-next-line no-console
    console.error(
      styleText(
        'yellow',
        '\n[SLOW TEST] It takes longer than 2s to wait for all events ' +
          'to settle in the afterEach hook\n',
      ),
    );
  }, 2000);

  await domainEvents.allSettled();
  // Once more for events emitted while the first round settled
  await domainEvents.allSettled();

  clearTimeout(timeout);

  try {
    const { mochaHooks } = snapshotExports;
    if (mochaHooks?.afterEach) {
      await mochaHooks.afterEach();
    }
  } finally {
    // Individual test afterEach hooks often call sinon.restore() which
    // strips the DNS stubs set in beforeAll; reapply so subsequent
    // tests don't hit real DNS on nocked domains.
    mockManager.disableNetwork();
  }
});

// Console-output guard check. Registered after the job-settling afterEach so
// vitest runs it FIRST (afterEach is LIFO) — restoring the real console before
// any later hook (e.g. the slow-test warning above) writes to it. A test's own
// sinon.restore / vi.restoreAllMocks runs in its inner afterEach, which is
// earlier still, so its spy is already gone and never leaks across files.
afterEach(() => {
  /* eslint-disable no-console -- restore the real console captured at module load */
  console.error = realConsoleError;
  console.warn = realConsoleWarn;
  /* eslint-enable no-console */

  if (isConsoleAllowed()) {
    return;
  }

  const errorCount = recordedConsoleError.length;
  const warnCount = recordedConsoleWarn.length;
  if (errorCount === 0 && warnCount === 0) {
    return;
  }

  const first = recordedConsoleError[0] ?? recordedConsoleWarn[0];
  const firstMessage = first.map((arg) => (typeof arg === 'string' ? arg : String(arg))).join(' ');
  throw new Error(
    `Unexpected console output in a passing test: ${errorCount} console.error, ` +
      `${warnCount} console.warn call(s).\nFirst message: ${firstMessage}\n` +
      'An unexpected console.error/warn fired in a passing test. Capture it ' +
      '(spy on console + assert) or call allowConsoleErrors() if it is genuinely unavoidable.',
  );
});

afterAll(async () => {
  const { mochaHooks } = snapshotExports;
  if (mochaHooks?.afterAll) {
    await mochaHooks.afterAll();
  }
});
