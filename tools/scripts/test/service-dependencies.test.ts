import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire, findPackageJSON } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { it, type TestContext } from 'node:test';
import type { ICruiseResult } from 'dependency-cruiser';
import picomatch from 'picomatch';
import ts from 'typescript';
import {
  committedBuildOutput,
  dependencyIdentity,
  missingTypeScript,
  readKnownViolations,
  scannerTypeScript,
} from '../lib/dependency-boundaries.ts';
import { legacyInventoryFile, readLegacyServices } from '../../configs/oxlint/legacy-services.ts';

const repository = path.resolve(import.meta.dirname, '../../..');
const services = 'ghost/core/server/services';
const alpha = `${services}/alpha`;
const config = 'ghost/core/shared/config.ts';
const resolver = 'tools/scripts/ci/service-dependency-resolver.mjs';
const depcruiseManifest =
  findPackageJSON('dependency-cruiser', import.meta.url) ??
  assert.fail('dependency-cruiser is not installed');
const cli = path.join(
  path.dirname(depcruiseManifest),
  (JSON.parse(readFileSync(depcruiseManifest, 'utf8')) as { bin: { depcruise: string } }).bin
    .depcruise,
);

function fixture(t: TestContext, files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'ghost-service-boundaries-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file: string, source: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), source);
  };
  for (const [file, source] of Object.entries({
    'package.json': '{"private":true,"type":"commonjs"}',
    '.dependency-cruiser.cjs': readFileSync(
      path.join(repository, '.dependency-cruiser.cjs'),
      'utf8',
    ),
    // alpha is not listed, so it is a standard service.
    [legacyInventoryFile]: JSON.stringify({
      services: { legacy: { kind: 'directory', disposition: 'migrate' } },
    }),
    'tools/scripts/package.json': '{"type":"module"}',
    'tools/configs/oxlint/package.json': '{"type":"module"}',
    '.dependency-cruiser-known-violations.json': '[]',
    'clients/empty.ts': 'export {};',
    'framework/empty.ts': 'export {};',
    [config]: 'export const enabled = true; export interface Config {}',
    ...files,
  })) {
    write(file, source);
  }
  for (const file of [
    'tools/scripts/lib/dependency-boundaries.ts',
    'tools/configs/oxlint/legacy-services.ts',
    'tools/scripts/ci/check-boundaries.ts',
  ]) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    cpSync(path.join(repository, file), path.join(root, file));
  }
  // Each workspace resolves its own dependencies, so the copied inventory reader
  // finds the YAML parser that @internal/cfg-oxlint declares.
  for (const file of [
    resolver,
    'tools/scripts/node_modules',
    'tools/configs/oxlint/node_modules',
  ]) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    symlinkSync(path.join(repository, file), path.join(root, file));
  }
  const run = (
    output = 'json',
    input = services,
    args: string[] = [],
    env: NodeJS.ProcessEnv = process.env,
  ) => {
    const result = spawnSync(
      process.execPath,
      [cli, input, '--config', '.dependency-cruiser.cjs', '--output-type', output, ...args],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...env, NO_COLOR: undefined },
      },
    );
    assert.ifError(result.error);
    assert.notEqual(result.status, null, result.stderr);
    return result;
  };
  return {
    write,
    run,
    root,
    lint(staged: string[] = [], env: NodeJS.ProcessEnv = process.env) {
      return spawnSync(
        process.execPath,
        ['tools/scripts/ci/check-boundaries.ts', ...(staged.length ? ['--', ...staged] : [])],
        {
          cwd: root,
          encoding: 'utf8',
          env: { ...env, NO_COLOR: undefined },
        },
      );
    },
    link(source: string, destination: string) {
      mkdirSync(path.dirname(path.join(root, destination)), { recursive: true });
      symlinkSync(path.join(root, source), path.join(root, destination));
    },
    graph(input = services): ICruiseResult {
      const result = run('json', input);
      assert.equal(result.status, 0, result.stderr);
      const graph: ICruiseResult = JSON.parse(result.stdout);
      assert.ok(graph.modules.length > 0, 'The fixture must actually be analyzed');
      return graph;
    },
  };
}

const violations = (graph: ICruiseResult) =>
  graph.summary.violations.map(({ rule, from, to }) => [rule.name, from, to]).sort();
const diagnosticLines = (stderr: string) =>
  stderr
    .trimEnd()
    .split('\n')
    .filter((line) => !line.startsWith('  '))
    .sort();
const edges = (graph: ICruiseResult) =>
  graph.modules
    .flatMap(({ source, dependencies }) =>
      dependencies.map(({ module, resolved }) => [source, module, resolved]),
    )
    .sort();
// The labels dependency-cruiser gives one import, such as type-only.
const labels = (graph: ICruiseResult, from: string, to: string) =>
  graph.modules
    .find(({ source }) => source === from)
    ?.dependencies.find(({ resolved }) => resolved === to)?.dependencyTypes;
const typeLabels = ['type-only', 'type-import'];
// Makes Node unable to find the typescript package from anywhere, whichever way
// the dependencies are installed.
const withoutTypeScript = `--import=data:text/javascript,${encodeURIComponent(`
  import { registerHooks } from 'node:module';
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'typescript' || specifier.startsWith('typescript/')) {
        throw Object.assign(new Error('typescript is hidden'), { code: 'ERR_MODULE_NOT_FOUND' });
      }
      return nextResolve(specifier, context);
    },
  });
`)}`;

it('enforces every implementation whether or not its service is a legacy entry', (t) => {
  const f = fixture(t, {
    [`${alpha}/implementation.ts`]: "import '../../../shared/config';",
    [`${alpha}/index.js`]: "require('../../../shared/config');",
    [`${services}/legacy/implementation.js`]: "require('../../../shared/config');",
    [`${services}/legacy/index.js`]: "require('../../../shared/config');",
    [`${services}/unlisted/helper.ts`]: "import '../../../shared/config';",
    [`${services}/unlisted.ts`]: "import '../../shared/config';",
  });
  const expected = [
    `${alpha}/implementation.ts`,
    `${services}/legacy/implementation.js`,
    `${services}/unlisted.ts`,
    `${services}/unlisted/helper.ts`,
  ].sort();
  assert.deepEqual(
    violations(f.graph()).map(([, from]) => from),
    expected,
  );
  assert.equal(f.run('err').status, 4);
  const markdown = f.run('markdown');
  assert.equal(markdown.status, 0);
  assert.ok(markdown.stdout.includes(`${services}/unlisted/helper.ts`));
  for (const entries of [{ alpha: {} }, {}]) {
    f.write(legacyInventoryFile, JSON.stringify({ services: entries }));
    assert.deepEqual(
      violations(f.graph()).map(([, from]) => from),
      expected,
    );
  }
});

it('rejects new and moved dependencies and stale entries through the boundary lint command', (t) => {
  const from = `${services}/legacy/implementation.js`;
  const known = { rule: 'service-dependencies', from, to: config };
  const f = fixture(t, {
    [from]: "require('../../../shared/config');",
    '.dependency-cruiser-known-violations.json': JSON.stringify([known]),
  });
  const initial = f.lint();
  assert.equal(initial.status, 0, initial.stderr);
  f.write(`${services}/legacy/new.js`, "require('../../../shared/config');");
  const added = f.lint();
  assert.equal(added.status, 1, added.stderr);
  assert.match(added.stderr, /legacy\/new.js/);
  f.write(from, '');
  const moved = f.lint();
  assert.equal(moved.status, 1, moved.stderr);
  assert.match(moved.stderr, /error service-dependencies:.*legacy\/new.js/);
  assert.match(moved.stderr, /stale known violation:.*legacy\/implementation.js/);
  f.write(`${services}/legacy/new.js`, '');
  const fixed = f.lint();
  assert.equal(fixed.status, 1, fixed.stderr);
  assert.match(fixed.stderr, /Remove it from .dependency-cruiser-known-violations.json/);
  f.write('.dependency-cruiser-known-violations.json', '[]');
  assert.equal(f.lint().status, 0);
});

it('applies the known violations when the commit hook checks only the staged files', (t) => {
  const from = `${services}/legacy/implementation.js`;
  const other = `${services}/legacy/other.js`;
  const f = fixture(t, {
    [from]: "require('../../../shared/config');",
    [other]: "require('../../../shared/config');",
    '.dependency-cruiser-known-violations.json': JSON.stringify(
      [from, other].map((file) => ({ rule: 'service-dependencies', from: file, to: config })),
    ),
  });
  // A file with a known violation can be committed.
  const known = f.lint([from]);
  assert.equal(known.status, 0, known.stderr);
  // The other file is not scanned, so its entry is not reported as stale.
  f.write(other, '');
  const partial = f.lint([from]);
  assert.equal(partial.status, 0, partial.stderr);
  assert.equal(f.lint().status, 1);
  // A new violation in a staged file still fails.
  f.write(`${services}/legacy/new.js`, "require('../../../shared/config');");
  const added = f.lint([`${services}/legacy/new.js`]);
  assert.equal(added.status, 1, added.stderr);
  assert.match(added.stderr, /error service-dependencies:.*legacy\/new.js/);
  // A file the scan skips leaves nothing to check.
  f.write('ghost/core/test/unit/skipped.js', "require('../../shared/config');");
  const skipped = f.lint(['ghost/core/test/unit/skipped.js']);
  assert.equal(skipped.status, 0, skipped.stderr);
});

it('rejects known violations for standard services, duplicates and non-service rules', (t) => {
  const known = { rule: 'service-dependencies', from: `${alpha}/implementation.ts`, to: config };
  const f = fixture(t, { '.dependency-cruiser-known-violations.json': JSON.stringify([known]) });
  assert.throws(() => readKnownViolations(f.root), /does not belong to a legacy service/);
  f.write(legacyInventoryFile, JSON.stringify({ services: { alpha: {} } }));
  f.write('.dependency-cruiser-known-violations.json', JSON.stringify([known, known]));
  assert.throws(() => readKnownViolations(f.root), /duplicate entry/);
  f.write(
    '.dependency-cruiser-known-violations.json',
    JSON.stringify([{ ...known, rule: 'core-not-bootstrap' }]),
  );
  assert.throws(() => readKnownViolations(f.root));
});

it('records each Core file against the legacy registry accessor it reads, so the list only shrinks', (t) => {
  const registry = 'ghost/core/legacy-registry/index.ts';
  const adapters = 'ghost/core/legacy-registry/adapter-manager.ts';
  const limits = 'ghost/core/legacy-registry/limits.ts';
  const model = 'ghost/core/server/models/user.js';
  const busy = `${services}/busy/index.js`;
  const read = (accessor: string) => `require('../../legacy-registry/${accessor}');`;
  const f = fixture(t, {
    [registry]: 'export function read() {}',
    [adapters]: "import { read } from './index'; export const getAdapterManager = () => read();",
    [limits]: "import { read } from './index'; export const getLimits = () => read();",
    'ghost/core/boot.js': "require('./legacy-registry');",
    [model]: read('adapter-manager'),
    [legacyInventoryFile]: JSON.stringify({
      services: { busy: { dependencyChecks: 'deferred' } },
    }),
    '.dependency-cruiser-known-violations.json': JSON.stringify([
      { rule: 'legacy-registry-accessors', from: model, to: adapters },
    ]),
  });
  // Boot registers and the accessors read the registry; the model's pair is recorded.
  const known = f.lint();
  assert.equal(known.status, 0, known.stderr);

  // A file that reads one instance and starts reading another is a new pair.
  f.write(model, `${read('adapter-manager')} ${read('limits')}`);
  const another = f.lint();
  assert.equal(another.status, 1, another.stderr);
  assert.match(another.stderr, new RegExp(`error legacy-registry-accessors: ${model} → ${limits}`));
  assert.match(
    another.stderr,
    /legacy-registry-accessors: Receive this instance as an argument from boot/,
  );
  // Reading the registry directly fails too.
  f.write(model, `${read('adapter-manager')} require('../../legacy-registry');`);
  const direct = f.lint();
  assert.equal(direct.status, 1, direct.stderr);
  assert.match(
    direct.stderr,
    new RegExp(`error legacy-registry-accessors: ${model} → ${registry}`),
  );
  // So does a service whose service checks are deferred.
  f.write(model, read('adapter-manager'));
  f.write(busy, "require('../../../legacy-registry/adapter-manager');");
  const deferred = f.lint();
  assert.equal(deferred.status, 1, deferred.stderr);
  assert.match(
    deferred.stderr,
    new RegExp(`error legacy-registry-accessors: ${busy} → ${adapters}`),
  );
  // A pair that is gone must be removed.
  f.write(busy, '');
  f.write(model, '');
  const stale = f.lint();
  assert.equal(stale.status, 1, stale.stderr);
  assert.match(stale.stderr, /stale known violation: .*user\.js → .*adapter-manager\.ts/);

  // An entry names a Core file and an accessor, never the registry itself.
  for (const entry of [
    { rule: 'legacy-registry-accessors', from: model, to: registry },
    { rule: 'legacy-registry-accessors', from: 'ghost/test/unit/user.test.js', to: adapters },
  ]) {
    f.write('.dependency-cruiser-known-violations.json', JSON.stringify([entry]));
    assert.throws(() => readKnownViolations(f.root));
  }
});

it('records each service root and Core file outside services that imports the adapter manager re-export', (t) => {
  const reExport = `${services}/adapter-manager/index.ts`;
  const root = `${alpha}/index.ts`;
  const outside = 'ghost/core/server/lib/image.js';
  const implementation = `${alpha}/implementation.ts`;
  const f = fixture(t, {
    [reExport]: 'export default { getAdapter() {} };',
    [outside]: "require('../services/adapter-manager');",
    '.dependency-cruiser-known-violations.json': JSON.stringify([
      { rule: 'adapter-manager-re-export', from: outside, to: reExport },
    ]),
  });
  const known = f.lint();
  assert.equal(known.status, 0, known.stderr);

  // A service root that starts importing it at runtime fails.
  f.write(root, "import adapterManager from '../adapter-manager'; adapterManager.getAdapter();");
  const added = f.lint();
  assert.equal(added.status, 1, added.stderr);
  assert.match(added.stderr, new RegExp(`error adapter-manager-re-export: ${root} → ${reExport}`));

  // Its type alone is allowed, and a service implementation is left to
  // service-dependencies, so no file is recorded under both rules. The lint
  // still fails, on service-dependencies alone.
  f.write(root, "import type adapterManager from '../adapter-manager'; export {};");
  f.write(implementation, "import adapterManager from '../adapter-manager'; adapterManager;");
  const allowed = f.lint();
  assert.equal(allowed.status, 1, allowed.stderr);
  assert.match(allowed.stderr, new RegExp(`error service-dependencies: ${implementation}`));
  assert.doesNotMatch(allowed.stderr, /adapter-manager-re-export/);
});

it('accepts the checked-in known violations', () => {
  assert.doesNotThrow(() => readKnownViolations(repository));
});

it('reports but does not gate legacy services that defer dependency checks', (t) => {
  const from = `${services}/busy/implementation.js`;
  const f = fixture(t, {
    [from]: "require('../../../shared/config');",
    [legacyInventoryFile]: JSON.stringify({
      services: { busy: { dependencyChecks: 'deferred' } },
    }),
  });
  const added = f.lint();
  assert.equal(added.status, 0, added.stderr);
  assert.match(added.stdout, /0 known violations, 1 in services with deferred enforcement/);
  assert.deepEqual(violations(f.graph()), [['service-dependencies', from, config]]);

  // Deferral covers the service rules only: other rules still gate the service.
  f.write(
    `${services}/busy/composed.ts`,
    "import '../../../../../framework/foundation/src/index.ts';",
  );
  f.write('framework/foundation/src/index.ts', 'export {};');
  const foundation = f.lint();
  assert.equal(foundation.status, 1, foundation.stderr);
  assert.match(
    foundation.stderr,
    /error foundation-composition-only: .*busy\/composed\.ts → framework\/foundation\/src\/index\.ts/,
  );
  rmSync(path.join(f.root, services, 'busy/composed.ts'));

  // A sibling that is not listed is still gated from its first file.
  f.write(`${services}/busy-extra/implementation.js`, "require('../../../shared/config');");
  const sibling = f.lint();
  assert.equal(sibling.status, 1, sibling.stderr);
  assert.match(sibling.stderr, /busy-extra\/implementation.js/);
  f.write(`${services}/busy-extra/implementation.js`, '');

  // Deferred services keep no entries, so the file cannot hide what they add.
  f.write(
    '.dependency-cruiser-known-violations.json',
    JSON.stringify([{ rule: 'service-dependencies', from, to: config }]),
  );
  assert.throws(() => readKnownViolations(f.root), /deferred enforcement/);
  const listed = f.lint();
  assert.equal(listed.status, 1, listed.stderr);
  f.write('.dependency-cruiser-known-violations.json', '[]');

  // Only the exact value defers checks.
  f.write(legacyInventoryFile, JSON.stringify({ services: { busy: { dependencyChecks: 'off' } } }));
  assert.throws(() => readKnownViolations(f.root), /can only be "deferred"/);

  // Deleting the legacy entry ends the deferral: the service must be standard.
  f.write(legacyInventoryFile, JSON.stringify({ services: {} }));
  const removed = f.lint();
  assert.equal(removed.status, 1, removed.stderr);
  assert.match(removed.stderr, /error service-dependencies:.*busy\/implementation.js/);
});

it('defers dependency checks only for the services that already had them deferred', () => {
  // Deferral may only shrink. Remove a name here when its entry is deleted.
  const allowed = ['automations', 'members', 'members-metafields', 'stripe'];
  const deferred = [...readLegacyServices(repository)]
    .filter(([, service]) => service.deferred)
    .map(([name]) => name);
  assert.deepEqual(
    deferred.filter((name) => !allowed.includes(name)),
    [],
    'Do not defer dependency checks for more services',
  );
});

it('matches external packages across stores without merging subpaths or workspace targets', () => {
  const violation = {
    rule: { name: 'service-dependencies', severity: 'error' as const },
    from: `${alpha}/implementation.ts`,
    to: '/store/one/node_modules/client/index.js',
    unresolvedTo: 'client',
  };
  const identity = dependencyIdentity(violation);
  assert.deepEqual(
    dependencyIdentity({ ...violation, to: '/store/two/node_modules/client/index.js' }),
    identity,
  );
  assert.notDeepEqual(
    dependencyIdentity({ ...violation, unresolvedTo: 'client/private' }),
    identity,
  );
  assert.notDeepEqual(dependencyIdentity({ ...violation, from: `${alpha}/moved.ts` }), identity);
  assert.equal(
    dependencyIdentity({ ...violation, to: 'packages/client/src/index.ts' }).to,
    'packages/client/src/index.ts',
  );
  assert.notDeepEqual(
    dependencyIdentity({ ...violation, to: 'packages/client/src/index.ts' }),
    dependencyIdentity({ ...violation, to: 'packages/client/src/moved.ts' }),
  );
});

it('continues enforcing non-service boundaries in the same scan', (t) => {
  const f = fixture(t, {
    'ghost/core/forbidden.ts': "import '../bootstrap/composition';",
    'ghost/bootstrap/composition.ts': 'export {};',
  });
  const result = f.lint();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /core-not-bootstrap/);
});

it('keeps framework code independent of the application and contracts, and Support independent of Foundation', (t) => {
  const support = 'framework/support/src/async';
  const supportTest = 'framework/support/test/async/forbidden.test.ts';
  const f = fixture(t, {
    'clients/admin/package.json': '{"name":"@tryghost/admin"}',
    'contracts/example/package.json': '{"name":"@tryghost/example-contract"}',
    'contracts/example/src/index.ts': 'export type Example = {};',
    'contracts/example/test/fixture.ts': 'export const fixture = {};',
    'node_modules/@tryghost/logging/package.json': '{"name":"@tryghost/logging","main":"index.js"}',
    'node_modules/@tryghost/logging/index.js': 'module.exports = {};',
    'node_modules/@tryghost/logging/index.d.ts': 'export type Logger = {};',
    [`${support}/index.ts`]: "export * from './pool.ts';",
    // Time and randomness are not application state, and types are not instances.
    [`${support}/pool.ts`]: `
      import '@tryghost/errors';
      import crypto from 'node:crypto';
      import type { Logger } from '@tryghost/logging';
      export const pool = (logger: Logger) => [crypto.randomUUID(), Date.now(), logger];
    `,
    'framework/foundation/src/index.ts': "import '../../support/src/async/index.ts';",
    [`${support}/forbidden.ts`]: `
      import '../../../../ghost/core/shared/config.ts';
      import '../../../../clients/empty.ts';
      import '#support/async';
      import 'ghost/core/shared/config';
      import '@tryghost/admin/src/app';
      import type { Example } from '../../../../contracts/example/src/index.ts';
      import type { Shape } from '@tryghost/example-contract';
      import '@tryghost/example-contract/structure';
      import '../../../../contracts/example/test/fixture.ts';
      import '../../../foundation/src/index.ts';
      import '@tryghost/foundation';
      import '#foundation/logging';
      import { readFileSync } from 'node:fs';
      import '@tryghost/logging';
      export const read = readFileSync;
      export type Types = [Example, Shape];
    `,
    // Framework tests are scanned too, and a type is application code like any other import.
    [supportTest]: "import type { Config } from '../../../../ghost/core/shared/config.ts';",
    // Tests may use the file system; only Support source may not.
    'framework/support/test/async/files.test.ts': "import 'node:fs';",
  });
  const result = f.lint();
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(
    diagnosticLines(result.stderr),
    [
      `error framework-not-application: ${support}/forbidden.ts → #support/async`,
      `error framework-not-application: ${support}/forbidden.ts → #foundation/logging`,
      `error framework-not-application: ${support}/forbidden.ts → clients/empty.ts`,
      `error framework-not-application: ${support}/forbidden.ts → ghost/core/shared/config.ts`,
      `error framework-not-application: ${support}/forbidden.ts → ghost/core/shared/config`,
      `error framework-not-application: ${support}/forbidden.ts → @tryghost/admin/src/app`,
      `error framework-not-application: ${support}/forbidden.ts → contracts/example/src/index.ts`,
      `error framework-not-application: ${support}/forbidden.ts → @tryghost/example-contract`,
      `error framework-not-application: ${support}/forbidden.ts → @tryghost/example-contract/structure`,
      `error framework-not-application: ${support}/forbidden.ts → contracts/example/test/fixture.ts`,
      `error framework-not-application: ${supportTest} → ghost/core/shared/config.ts`,
      `error support-not-foundation: ${support}/forbidden.ts → #foundation/logging`,
      `error support-not-foundation: ${support}/forbidden.ts → @tryghost/foundation`,
      `error support-not-foundation: ${support}/forbidden.ts → framework/foundation/src/index.ts`,
      `error support-no-instances: ${support}/forbidden.ts → fs`,
      `error support-no-instances: ${support}/forbidden.ts → @tryghost/logging`,
    ].sort(),
  );
  // The commit hook checks staged framework source and test files with the same rules.
  assert.equal(f.lint([`${support}/forbidden.ts`]).status, 1);
  assert.equal(f.lint([supportTest]).status, 1);
  rmSync(path.join(f.root, support, 'forbidden.ts'));
  rmSync(path.join(f.root, supportTest));
  const clean = f.lint();
  assert.equal(clean.status, 0, clean.stderr);
});

it('allows Foundation at runtime only in composition and its types anywhere, by alias, name or path, from source or build', (t) => {
  const foundation = 'framework/foundation';
  const support = 'framework/support';
  const lib = 'ghost/core/server/lib';
  const category = (name: string) => ({
    source: `./src/${name}/index.ts`,
    types: `./build/${name}/index.d.ts`,
    default: `./build/${name}/index.js`,
  });
  const f = fixture(t, {
    'ghost/package.json': JSON.stringify({
      name: 'ghost',
      imports: { '#support/*': '@tryghost/support/*', '#foundation/*': '@tryghost/foundation/*' },
    }),
    [`${foundation}/package.json`]: JSON.stringify({
      name: '@tryghost/foundation',
      type: 'module',
      exports: {
        './logging': category('logging'),
        './adapter-manager': category('adapter-manager'),
      },
    }),
    [`${foundation}/src/logging/index.ts`]:
      'export const createLogger = () => ({}); export type Logger = {};',
    [`${foundation}/src/adapter-manager/index.ts`]: 'export class AdapterManager {}',
    [`${support}/package.json`]: JSON.stringify({
      name: '@tryghost/support',
      type: 'module',
      exports: { './async': category('async') },
    }),
    [`${support}/src/async/index.ts`]: 'export const pool = 1;',
    // Valid: composition builds Foundation's instances, the validation CLI
    // shares the adapter loader, Core and shared modules import Foundation types
    // in either type-only form, and application code imports Support through
    // its alias.
    'ghost/bootstrap/logging.ts':
      "import { createLogger } from '#foundation/logging'; createLogger();",
    'ghost/bootstrap/adapters/index.ts':
      "import { AdapterManager } from '#foundation/adapter-manager'; new AdapterManager();",
    'ghost/bin/validate-adapters.ts':
      "import { AdapterManager } from '#foundation/adapter-manager'; new AdapterManager();",
    [`${lib}/typed.ts`]:
      "import type { Logger } from '#foundation/logging'; export type L = Logger;",
    [`${lib}/inline-typed.ts`]:
      "import { type Logger } from '#foundation/logging'; export type L = Logger;",
    'ghost/shared/limits/index.ts': 'export const limits = {};',
    'ghost/shared/limits/typed.ts':
      "import type { Logger } from '#foundation/logging'; export type L = Logger;",
    'ghost/shared/limits/inline-typed.ts':
      "import { type Logger } from '#foundation/logging'; export type L = Logger;",
    [`${lib}/approved.ts`]: "import { pool } from '#support/async'; export const p = pool;",
    // Invalid.
    [`${lib}/runtime.ts`]: "import { createLogger } from '#foundation/logging'; createLogger();",
    'ghost/shared/limits/runtime.ts':
      "import { createLogger } from '#foundation/logging'; createLogger();",
    // Both: only the runtime import fails.
    [`${lib}/mixed.ts`]:
      "import type { Logger } from '#foundation/logging'; import { AdapterManager } from '#foundation/adapter-manager'; export type L = Logger; new AdapterManager();",
    'ghost/bootstrap/other.ts':
      "import { AdapterManager } from '#foundation/adapter-manager'; new AdapterManager();",
    [`${lib}/by-name.ts`]: "import { pool } from '@tryghost/support/async'; export const p = pool;",
    [`${lib}/by-path.ts`]:
      "import { pool } from '../../../../framework/support/src/async/index.ts'; export const p = pool;",
    'clients/empty.ts': "import '@tryghost/foundation/logging';",
  });
  f.link(foundation, 'ghost/node_modules/@tryghost/foundation');
  f.link(support, 'ghost/node_modules/@tryghost/support');
  const expected = (build: boolean) => {
    const file = (pkg: string, name: string) =>
      build ? `${pkg}/build/${name}/index.js` : `${pkg}/src/${name}/index.ts`;
    return [
      `error foundation-composition-only: ${lib}/runtime.ts → ${file(foundation, 'logging')}`,
      `error foundation-composition-only: ghost/shared/limits/runtime.ts → ${file(foundation, 'logging')}`,
      `error foundation-composition-only: ${lib}/mixed.ts → ${file(foundation, 'adapter-manager')}`,
      `error foundation-composition-only: clients/empty.ts → @tryghost/foundation/logging`,
      `error foundation-adapter-manager-composition-only: ghost/bootstrap/other.ts → ${file(foundation, 'adapter-manager')}`,
      `error framework-through-import-aliases: ${lib}/by-name.ts → ${file(support, 'async')}`,
      `error framework-through-import-aliases: ${lib}/by-path.ts → ${support}/src/async/index.ts`,
    ].sort();
  };
  const source = f.lint();
  assert.equal(source.status, 1, source.stderr);
  assert.deepEqual(diagnosticLines(source.stderr), expected(false));
  // Built resolution, the files Ghost loads at runtime, reaches the same verdicts.
  for (const [pkg, name] of [
    [foundation, 'logging'],
    [foundation, 'adapter-manager'],
    [support, 'async'],
  ]) {
    f.write(`${pkg}/build/${name}/index.js`, 'export {};');
    f.write(`${pkg}/build/${name}/index.d.ts`, 'export {};');
  }
  const built = f.lint([], { ...process.env, GHOST_DEPENDENCY_RESOLUTION: 'built' });
  assert.equal(built.status, 1, built.stderr);
  assert.deepEqual(diagnosticLines(built.stderr), expected(true));
});

it('keeps Core from importing bootstrap, including type-only imports, while bootstrap imports Core', (t) => {
  const f = fixture(t, {
    'ghost/bootstrap/index.ts': "import '../core/shared/config.ts'; export type Options = {};",
    'ghost/core/server/lib/runtime.js': "require('../../../bootstrap/index.ts');",
    'ghost/core/shared/typed.ts': "import type { Options } from '../../bootstrap/index.ts';",
  });
  const result = f.lint();
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(
    diagnosticLines(result.stderr),
    [
      'error core-not-bootstrap: ghost/core/server/lib/runtime.js → ghost/bootstrap/index.ts',
      'error core-not-bootstrap: ghost/core/shared/typed.ts → ghost/bootstrap/index.ts',
    ].sort(),
  );
  rmSync(path.join(f.root, 'ghost/core/server/lib/runtime.js'));
  rmSync(path.join(f.root, 'ghost/core/shared/typed.ts'));
  const clean = f.lint();
  assert.equal(clean.status, 0, clean.stderr);
});

it('resolves #support/* from a service to the Support source the allowlist names', (t) => {
  const support = 'framework/support';
  const f = fixture(t, {
    'ghost/package.json': JSON.stringify({
      name: 'ghost',
      imports: { '#support/*': '@tryghost/support/*' },
    }),
    [`${alpha}/approved.js`]: "require('#support/async');",
    [`${support}/package.json`]: JSON.stringify({
      name: '@tryghost/support',
      type: 'module',
      exports: {
        './async': {
          source: './src/async/index.ts',
          types: './build/async/index.d.ts',
          default: './build/async/index.js',
        },
      },
    }),
    [`${support}/src/async/index.ts`]: 'export const pool = 1;',
  });
  f.link(support, 'ghost/node_modules/@tryghost/support');
  const graph = f.graph();
  assert.ok(
    edges(graph).some(
      ([from, specifier, to]) =>
        from === `${alpha}/approved.js` &&
        specifier === '#support/async' &&
        to === `${support}/src/async/index.ts`,
    ),
  );
  assert.deepEqual(violations(graph), []);
});

it('allows Better Auth values from subpaths and types from the root, but not values from the root', (t) => {
  const auth = 'ghost/core/server/auth/better-auth';
  const f = fixture(t, {
    [`${auth}/subpath.ts`]: "import { APIError } from 'better-auth/api'; export default APIError;",
    [`${auth}/typed.ts`]: "import type { User } from 'better-auth'; export type A = User;",
    [`${auth}/value.ts`]: "import { APIError } from 'better-auth'; export default APIError;",
  });
  f.write(
    'node_modules/better-auth/package.json',
    JSON.stringify({
      name: 'better-auth',
      type: 'module',
      exports: { '.': './dist/index.mjs', './api': './dist/api/index.mjs' },
    }),
  );
  f.write('node_modules/better-auth/dist/index.mjs', 'export class APIError {}');
  f.write('node_modules/better-auth/dist/api/index.mjs', 'export class APIError {}');
  const root = 'node_modules/better-auth/dist/index.mjs';
  const graph = f.graph('ghost/core');
  assert.ok(labels(graph, `${auth}/typed.ts`, root)?.includes('type-only'));
  assert.deepEqual(violations(graph), [
    ['core-better-auth-via-subpaths', `${auth}/value.ts`, root],
  ]);
});

it('names the file the installed Better Auth root entry point resolves to', () => {
  // The rule matches the resolved file, so it would stop matching, silently, if an upgrade
  // moved the root entry point.
  const { forbidden } = createRequire(import.meta.url)(
    path.join(repository, '.dependency-cruiser.cjs'),
  ) as { forbidden: { name: string; to: { path: string } }[] };
  const rule = forbidden.find(({ name }) => name === 'core-better-auth-via-subpaths');
  assert.ok(rule);
  const core = createRequire(path.join(repository, 'ghost/package.json'));
  assert.match(core.resolve('better-auth'), new RegExp(rule.to.path));
  assert.doesNotMatch(core.resolve('better-auth/api'), new RegExp(rule.to.path));
  assert.doesNotMatch(core.resolve('better-auth/minimal'), new RegExp(rule.to.path));
});

it('rejects a defineService root outside the services directory, from source or build', (t) => {
  const support = 'framework/support';
  const use = "import { defineService } from '#support/service'; export default defineService;";
  const outside = 'ghost/core/server/lib/capability/index.ts';
  const nested = `${alpha}/nested/index.ts`;
  const bootstrap = 'ghost/bootstrap/capability.ts';
  const f = fixture(t, {
    'ghost/package.json': JSON.stringify({
      name: 'ghost',
      imports: { '#support/*': '@tryghost/support/*' },
    }),
    [`${support}/package.json`]: JSON.stringify({
      name: '@tryghost/support',
      type: 'module',
      exports: {
        './service': {
          source: './src/service/index.ts',
          types: './build/service/index.d.ts',
          default: './build/service/index.js',
        },
      },
    }),
    [`${support}/src/service/index.ts`]: 'export const defineService = () => ({});',
    [`${support}/build/service/index.js`]: 'export const defineService = () => ({});',
    [`${alpha}/index.ts`]: use,
    // Types say nothing about where an instance is built.
    'ghost/core/server/web/consumer.ts':
      "import type { defineService } from '#support/service'; export type Root = typeof defineService;",
  });
  f.link(support, 'ghost/node_modules/@tryghost/support');
  const allowed = f.lint();
  assert.equal(allowed.status, 0, allowed.stderr);
  f.write(outside, use);
  f.write(nested, use);
  f.write(bootstrap, use);
  for (const [resolution, helper] of [
    ['source', `${support}/src/service/index.ts`],
    ['built', `${support}/build/service/index.js`],
  ]) {
    const rejected = f.lint([], { ...process.env, GHOST_DEPENDENCY_RESOLUTION: resolution });
    assert.equal(rejected.status, 1, rejected.stderr);
    for (const file of [outside, nested, bootstrap]) {
      assert.ok(
        rejected.stderr.includes(`error service-roots-in-services: ${file} → ${helper}`),
        rejected.stderr,
      );
    }
    assert.equal(
      rejected.stderr.match(/^error service-roots-in-services:/gm)?.length,
      3,
      rejected.stderr,
    );
  }
  // Known violations are for legacy service dependencies, so this cannot be recorded as one.
  f.write(
    '.dependency-cruiser-known-violations.json',
    JSON.stringify([
      { rule: 'service-roots-in-services', from: outside, to: `${support}/src/service/index.ts` },
    ]),
  );
  assert.throws(() => readKnownViolations(f.root));
});

it('allows moment-timezone only in the named service files', (t) => {
  const stats = `${services}/stats`;
  const moment = "require('moment-timezone');";
  const f = fixture(t, {
    'node_modules/moment-timezone/package.json': '{"name":"moment-timezone","main":"index.js"}',
    'node_modules/moment-timezone/index.js': 'module.exports = {};',
    'node_modules/moment/package.json': '{"name":"moment","main":"moment.js"}',
    'node_modules/moment/moment.js': 'module.exports = {};',
    [`${stats}/index.ts`]: 'export {};',
    [`${stats}/helper.js`]: 'module.exports = {};',
    [`${services}/staff/index.ts`]: 'export {};',
    // Named files may import Moment Timezone and their own service, as before.
    [`${stats}/posts-stats-service.js`]: `${moment} require('./helper');`,
    [`${stats}/utils/date-utils.js`]: `${moment} require('../helper');`,
    [`${services}/staff/staff-service-emails.js`]: moment,
    // Every other file, and every other dependency of a named file, is still refused.
    [`${stats}/members-stats-service.js`]: "require('../../../shared/config');",
    [`${stats}/mrr-stats-service.js`]: "require('moment');",
    [`${stats}/referrers-stats-service.js`]: "require('../staff/staff-service-emails');",
    [`${stats}/content-stats-service.js`]: moment,
    [`${stats}/nested/posts-stats-service.js`]: moment,
    [`${stats}/posts-stats-service.ts`]: moment,
    [`${services}/staff/posts-stats-service.js`]: moment,
  });
  assert.deepEqual(violations(f.graph()), [
    [
      'service-dependencies',
      `${services}/staff/posts-stats-service.js`,
      'node_modules/moment-timezone/index.js',
    ],
    [
      'service-dependencies',
      `${stats}/content-stats-service.js`,
      'node_modules/moment-timezone/index.js',
    ],
    ['service-dependencies', `${stats}/members-stats-service.js`, config],
    ['service-dependencies', `${stats}/mrr-stats-service.js`, 'node_modules/moment/moment.js'],
    [
      'service-dependencies',
      `${stats}/nested/posts-stats-service.js`,
      'node_modules/moment-timezone/index.js',
    ],
    [
      'service-dependencies',
      `${stats}/posts-stats-service.ts`,
      'node_modules/moment-timezone/index.js',
    ],
    [
      'service-dependencies',
      `${stats}/referrers-stats-service.js`,
      `${services}/staff/staff-service-emails.js`,
    ],
  ]);
});

it('keeps native ignore-known behavior documented: moves fail but stale entries are accepted', (t) => {
  const from = `${services}/legacy/implementation.js`;
  const f = fixture(t, { [from]: "require('../../../shared/config');" });
  f.write('native-baseline.json', JSON.stringify(f.graph().summary.violations));
  assert.equal(f.run('err', services, ['--ignore-known', 'native-baseline.json']).status, 0);
  f.write(from, '');
  assert.equal(f.run('err', services, ['--ignore-known', 'native-baseline.json']).status, 0);
  f.write(`${services}/legacy/moved.js`, "require('../../../shared/config');");
  assert.equal(f.run('err', services, ['--ignore-known', 'native-baseline.json']).status, 1);
});

it('allows same-service code, explicit types, approved libraries and root wiring', (t) => {
  const f = fixture(t, {
    [`${alpha}/index.ts`]: "import '../../../shared/config';",
    [`${alpha}/helper.ts`]: 'export const helper = true;',
    'ghost/core/server/lib/db-types/date.ts': 'export const date = true;',
    'ghost/core/server/lib/db-types/boolean.ts': 'export const boolean = true;',
    'ghost/core/server/lib/db-types/json.ts': 'export const json = true;',
    'ghost/core/server/lib/public-jwk.ts': 'export const key = true;',
    [`${services}/jobs-service/job.ts`]: 'export class Job {}',
    [`${alpha}/implementation.ts`]: `
      import './helper'; import type {Config} from '../../../shared/config';
      export type {Config} from '../../../shared/config';
      import '@tryghost/errors'; import '@tryghost/errors/detail'; import '@tryghost/tpl'; import '@tryghost/security'; import 'zod';
      import 'node:crypto'; import 'util'; import 'bson-objectid';
      import '../../lib/db-types/date'; import '../../lib/db-types/boolean'; import '../../lib/db-types/json';
      import '../../lib/public-jwk'; import '../jobs-service/job';
    `,
  });
  for (const name of [
    '@tryghost/errors',
    '@tryghost/tpl',
    '@tryghost/security',
    'zod',
    'bson-objectid',
  ]) {
    f.write(
      `node_modules/${name}/package.json`,
      JSON.stringify({
        name,
        main: 'index.js',
        exports: { '.': './index.js', './detail': './detail.js' },
      }),
    );
    f.write(`node_modules/${name}/index.js`, 'module.exports = {};');
    f.write(`node_modules/${name}/detail.js`, 'module.exports = {};');
  }
  assert.deepEqual(violations(f.graph()), []);
  assert.equal(f.run('err').status, 0);
});

it('sees type-only imports and leaves them out of the runtime dependency rules', (t) => {
  const imports = {
    'declaration.ts':
      "import type { Config } from '../../../shared/config'; export type A = Config;",
    'specifier.ts': "import { type Config } from '../../../shared/config'; export type B = Config;",
    'reexport.ts': "export type { Config } from '../../../shared/config';",
    'inline.ts': "export type C = import('../../../shared/config').Config;",
  };
  const f = fixture(t, {
    ...Object.fromEntries(
      Object.entries(imports).map(([file, source]) => [`${alpha}/${file}`, source]),
    ),
    [`${alpha}/index.ts`]: 'export interface Root {}',
    [`${alpha}/own.ts`]: "import type { Root } from './index'; export type D = Root;",
    // The compiler drops this import, because the binding is only used as a type.
    // The scan reads the source, where it is an ordinary import.
    [`${alpha}/elided.ts`]:
      "import { Config } from '../../../shared/config'; export type E = Config;",
    [`${alpha}/value.ts`]:
      "import { enabled } from '../../../shared/config'; export default enabled;",
  });
  const graph = f.graph();
  for (const file of Object.keys(imports)) {
    const found = labels(graph, `${alpha}/${file}`, config);
    assert.ok(
      found?.some((label) => typeLabels.includes(label)),
      `${file} must reach ${config} as a type: ${JSON.stringify(found)}`,
    );
  }
  assert.ok(labels(graph, `${alpha}/own.ts`, `${alpha}/index.ts`)?.includes('type-only'));
  for (const file of ['elided.ts', 'value.ts']) {
    const found = labels(graph, `${alpha}/${file}`, config);
    assert.ok(found && !found.some((label) => typeLabels.includes(label)), JSON.stringify(found));
  }
  assert.deepEqual(violations(graph), [
    ['service-dependencies', `${alpha}/elided.ts`, config],
    ['service-dependencies', `${alpha}/value.ts`, config],
  ]);
});

it('applies a rule that does not exclude types to type-only imports', (t) => {
  const f = fixture(t, {
    'ghost/core/shared/typed.ts':
      "import type { Model } from '../server/models/model'; export type B = Model;",
    'ghost/core/server/models/model.ts': 'export interface Model {}',
  });
  const graph = f.graph('ghost/core');
  assert.ok(
    labels(graph, 'ghost/core/shared/typed.ts', 'ghost/core/server/models/model.ts')?.includes(
      'type-only',
    ),
  );
  assert.deepEqual(violations(graph), [
    [
      'shared-not-server-or-frontend',
      'ghost/core/shared/typed.ts',
      'ghost/core/server/models/model.ts',
    ],
  ]);
});

it('allows the listed types-only packages without allowing other unresolved imports', (t) => {
  const typesOnly = (name: string) => ({
    [`node_modules/${name}/package.json`]: JSON.stringify({
      name,
      types: './index.d.ts',
      exports: { '.': { types: './index.d.ts' } },
    }),
    [`node_modules/${name}/index.d.ts`]: 'export type ReadonlyDeep<T> = T;',
  });
  const f = fixture(t, {
    ...typesOnly('type-fest'),
    ...typesOnly('type-fest-extra'),
    'node_modules/runtime/package.json': '{"name":"runtime","main":"index.js"}',
    'node_modules/runtime/index.js': 'module.exports = {};',
    [`${alpha}/listed.ts`]:
      "import type { ReadonlyDeep } from 'type-fest'; export type A = ReadonlyDeep<string>;",
    [`${alpha}/unlisted.ts`]:
      "import type { ReadonlyDeep } from 'type-fest-extra'; export type B = ReadonlyDeep<string>;",
    // A package with JavaScript resolves, so its type-only import keeps its label.
    [`${alpha}/typed.ts`]: "import type { Thing } from 'runtime'; export type C = Thing;",
    [`${alpha}/runtime.ts`]: "import 'runtime';",
  });
  const graph = f.graph();
  // The scan cannot resolve a package without JavaScript, and an unresolved
  // import carries no type-only label for the rules to exclude.
  assert.deepEqual(labels(graph, `${alpha}/listed.ts`, 'type-fest'), ['unknown']);
  assert.ok(
    labels(graph, `${alpha}/typed.ts`, 'node_modules/runtime/index.js')?.includes('type-only'),
  );
  assert.deepEqual(violations(graph), [
    ['service-dependencies', `${alpha}/runtime.ts`, 'node_modules/runtime/index.js'],
    ['service-dependencies', `${alpha}/unlisted.ts`, 'type-fest-extra'],
    ['service-unresolved', `${alpha}/unlisted.ts`, 'type-fest-extra'],
  ]);
});

it('lists as types-only only packages that publish no JavaScript', () => {
  const { typesOnlyPackages } = createRequire(import.meta.url)(
    path.join(repository, '.dependency-cruiser.cjs'),
  ) as { typesOnlyPackages: string[] };
  assert.deepEqual(typesOnlyPackages, ['type-fest']);
  // The condition each exports target is published under, such as types or import.
  const conditions = (target: unknown, condition = 'default'): string[] =>
    typeof target === 'string'
      ? [condition]
      : Object.entries(target ?? {}).flatMap(([key, value]) =>
          conditions(value, key.startsWith('.') ? condition : key),
        );
  for (const name of typesOnlyPackages) {
    // Ghost Core's own dependency, wherever the package manager stores it.
    const manifest = JSON.parse(
      readFileSync(path.join(repository, 'ghost/node_modules', name, 'package.json'), 'utf8'),
    ) as Record<string, unknown>;
    for (const field of ['main', 'module', 'browser', 'bin']) {
      assert.equal(manifest[field], undefined, `${name} has a ${field} entry`);
    }
    assert.ok(manifest.exports, `${name} must restrict its entries with exports`);
    assert.deepEqual([...new Set(conditions(manifest.exports))], ['types'], name);
  }
});

it('reads the TypeScript compiler from what the scanner reports about itself', () => {
  const report = (available: boolean, currentVersion: string) => [
    { name: 'javascript', version: '*', available: true, currentVersion: 'acorn@8.19.0' },
    { name: 'typescript', version: '>=2.0.0 <7.0.0', available, currentVersion },
  ];
  assert.equal(scannerTypeScript(report(true, 'typescript@6.0.3')), 'typescript@6.0.3');
  // Not installed where dependency-cruiser looks.
  assert.equal(scannerTypeScript(report(false, '-')), undefined);
  // Found by require but not by import, so it is never loaded.
  assert.equal(scannerTypeScript(report(true, '-')), undefined);
  assert.equal(scannerTypeScript([]), undefined);
  assert.equal(scannerTypeScript(undefined), undefined);
});

it('finds the TypeScript compiler in the report of a scan, coloured or not', (t) => {
  const f = fixture(t, { [`${alpha}/implementation.ts`]: 'export {};' });
  // The way these tests are run, the scanner must have it. Tools that colour
  // their output, as Nx tells them to, must not change the answer.
  for (const colour of ['0', '1']) {
    const result = f.run('json', services, [], { ...process.env, FORCE_COLOR: colour });
    assert.equal(result.status, 0, result.stderr);
    const graph: ICruiseResult = JSON.parse(result.stdout);
    assert.match(
      scannerTypeScript(graph.summary.environment?.transpilersFound) ?? '',
      /^typescript@\d/,
      missingTypeScript,
    );
  }
});

it('fails instead of scanning when dependency-cruiser cannot load TypeScript', (t) => {
  const from = `${alpha}/implementation.ts`;
  const f = fixture(t, {
    [from]: "import type { Config } from '../../../shared/config'; export type A = Config;",
  });
  const found = f.lint();
  assert.equal(found.status, 0, found.stderr);
  const env = {
    ...process.env,
    NODE_OPTIONS: [process.env.NODE_OPTIONS, withoutTypeScript].filter(Boolean).join(' '),
  };
  // Without the guard the scan still succeeds, and reports something else.
  const hidden = f.run('json', services, [], env);
  assert.equal(hidden.status, 0, hidden.stderr);
  const degraded: ICruiseResult = JSON.parse(hidden.stdout);
  assert.notDeepEqual(degraded.modules, f.graph().modules);
  assert.equal(scannerTypeScript(degraded.summary.environment?.transpilersFound), undefined);
  for (const staged of [[], [from]]) {
    const missing = f.lint(staged, env);
    assert.equal(missing.status, 1, missing.stdout);
    assert.equal(missing.stderr.trim(), missingTypeScript);
    assert.equal(missing.stdout, '');
  }
});

it('allows the exact libraries required by Custom Theme Settings without allowing siblings', (t) => {
  const approved = ['@tryghost/nql', '@tryghost/nql/index.js'];
  const rejected = ['@tryghost/nql/other', '@tryghost/nql-extra'];
  const f = fixture(t, {
    [`${alpha}/approved.js`]: approved.map((name) => `require('${name}');`).join('\n'),
    [`${alpha}/rejected.ts`]: rejected.map((name) => `import '${name}';`).join('\n'),
  });
  for (const name of ['@tryghost/nql', '@tryghost/nql-extra']) {
    f.write(`node_modules/${name}/package.json`, JSON.stringify({ name, main: 'index.js' }));
    f.write(`node_modules/${name}/index.js`, 'module.exports = {};');
    f.write(`node_modules/${name}/other.js`, 'module.exports = {};');
  }
  const graph = f.graph();
  assert.equal(
    edges(graph).filter(([from]) => from === `${alpha}/approved.js`).length,
    approved.length,
  );
  assert.deepEqual(
    violations(graph),
    ['node_modules/@tryghost/nql/other.js', 'node_modules/@tryghost/nql-extra/index.js']
      .map((to) => ['service-dependencies', `${alpha}/rejected.ts`, to])
      .sort(),
  );
});

it('allows individual Lodash functions without allowing the whole library, its builds or lodash/fp', (t) => {
  const approved = ['lodash/isEmpty', 'lodash/isEmpty.js', 'lodash/pick', 'lodash/indexOf'];
  const rejected = {
    lodash: 'index.js',
    'lodash/index': 'index.js',
    'lodash/lodash': 'lodash.js',
    'lodash/core': 'core.js',
    'lodash/core.min': 'core.min.js',
    'lodash/fp': 'fp.js',
    'lodash/fp/map': 'fp/map.js',
    'lodash/_baseGet': '_baseGet.js',
    'lodash-es/pick': '../lodash-es/pick.js',
  };
  const f = fixture(t, {
    [`${alpha}/approved.js`]: approved.map((name) => `require('${name}');`).join('\n'),
    [`${alpha}/rejected.js`]: Object.keys(rejected)
      .map((name) => `require('${name}');`)
      .join('\n'),
  });
  f.write('node_modules/lodash/package.json', JSON.stringify({ name: 'lodash', main: 'index.js' }));
  f.write('node_modules/lodash-es/package.json', JSON.stringify({ name: 'lodash-es' }));
  for (const file of [
    'isEmpty.js',
    'pick.js',
    'indexOf.js',
    ...Object.values(rejected).filter((target) => !target.startsWith('..')),
  ]) {
    f.write(`node_modules/lodash/${file}`, 'module.exports = {};');
  }
  f.write('node_modules/lodash-es/pick.js', 'module.exports = {};');
  const graph = f.graph();
  assert.equal(edges(graph).filter(([from]) => from === `${alpha}/approved.js`).length, 4);
  assert.deepEqual(
    violations(graph),
    [...new Set(Object.values(rejected))]
      .map((file) => [
        'service-dependencies',
        `${alpha}/rejected.js`,
        `node_modules/${file.startsWith('..') ? file.slice(3) : `lodash/${file}`}`,
      ])
      .sort(),
  );
});

it('allows the exact libraries required by Member Attribution without allowing siblings', (t) => {
  const approved = [
    '@tryghost/string',
    '@tryghost/string/lib/index',
    '@tryghost/referrer-parser',
    '@tryghost/referrer-parser/dist/index.cjs',
    '@tryghost/referrer-parser/dist/index.js',
    '../../lib/common/to-plain',
    '../../lib/link-replacer',
  ];
  const rejected = [
    '@tryghost/string/other',
    '@tryghost/referrer-parser/other',
    '@tryghost/string-extra',
    '@tryghost/referrer-parser-extra',
    '../../lib/common/to-plain-extra',
    '../../lib/link-replacer-extra',
  ];
  const f = fixture(t, {
    [`${alpha}/approved.js`]: approved.map((name) => `require('${name}');`).join('\n'),
    [`${alpha}/rejected.ts`]: rejected.map((name) => `import '${name}';`).join('\n'),
    'ghost/core/server/lib/common/to-plain.ts': 'export const toPlain = (value) => value;',
    'ghost/core/server/lib/link-replacer.ts': 'export {};',
    'ghost/core/server/lib/common/to-plain-extra.ts': 'export {};',
    'ghost/core/server/lib/link-replacer-extra.js': 'module.exports = {};',
  });
  for (const [name, main] of [
    ['@tryghost/string', 'lib/index.js'],
    ['@tryghost/referrer-parser', 'dist/index.cjs'],
    ['@tryghost/string-extra', 'index.js'],
    ['@tryghost/referrer-parser-extra', 'index.js'],
  ]) {
    f.write(`node_modules/${name}/package.json`, JSON.stringify({ name, main }));
    f.write(`node_modules/${name}/${main}`, 'module.exports = {};');
    f.write(`node_modules/${name}/other.js`, 'module.exports = {};');
  }
  f.write('node_modules/@tryghost/referrer-parser/dist/index.js', 'module.exports = {};');
  const graph = f.graph();
  assert.equal(
    edges(graph).filter(([from]) => from === `${alpha}/approved.js`).length,
    approved.length,
  );
  assert.deepEqual(
    violations(graph),
    [
      'node_modules/@tryghost/string/other.js',
      'node_modules/@tryghost/referrer-parser/other.js',
      'node_modules/@tryghost/string-extra/index.js',
      'node_modules/@tryghost/referrer-parser-extra/index.js',
      'ghost/core/server/lib/common/to-plain-extra.ts',
      'ghost/core/server/lib/link-replacer-extra.js',
    ]
      .map((to) => ['service-dependencies', `${alpha}/rejected.ts`, to])
      .sort(),
  );
});

it('allows the exact libraries and image helpers required by Media inliner without allowing siblings', (t) => {
  const approved = [
    'mime-types',
    'path',
    'node:path',
    'vm',
    'node:vm',
    '../../lib/image/image-content',
    '../../lib/image/svg-sanitizer',
  ];
  const rejected = [
    'mime-types/other',
    'mime-types-extra',
    'node:fs',
    '../../lib/image/image-formats',
    '../../lib/image/svg-sanitizer-extra',
  ];
  const f = fixture(t, {
    [`${alpha}/approved.js`]: approved.map((name) => `require('${name}');`).join('\n'),
    [`${alpha}/rejected.ts`]: rejected.map((name) => `import '${name}';`).join('\n'),
    'ghost/core/server/lib/image/image-content.ts': 'export const isSvgExtension = () => false;',
    'ghost/core/server/lib/image/svg-sanitizer.ts': 'export const sanitizeSvgBuffer = () => null;',
    'ghost/core/server/lib/image/image-formats.ts': 'export const getImageFormat = () => null;',
    'ghost/core/server/lib/image/svg-sanitizer-extra.ts': 'export {};',
  });
  for (const name of ['mime-types', 'mime-types-extra']) {
    f.write(`node_modules/${name}/package.json`, JSON.stringify({ name, main: 'index.js' }));
    f.write(`node_modules/${name}/index.js`, 'module.exports = {};');
    f.write(`node_modules/${name}/other.js`, 'module.exports = {};');
  }
  const graph = f.graph();
  // The bare and node: forms of a built-in resolve to one edge each.
  assert.deepEqual(
    edges(graph)
      .filter(([from]) => from === `${alpha}/approved.js`)
      .map(([, , to]) => to)
      .sort(),
    [
      'ghost/core/server/lib/image/image-content.ts',
      'ghost/core/server/lib/image/svg-sanitizer.ts',
      'node_modules/mime-types/index.js',
      'path',
      'vm',
    ],
  );
  assert.deepEqual(
    violations(graph),
    [
      'node_modules/mime-types/other.js',
      'node_modules/mime-types-extra/index.js',
      'fs',
      'ghost/core/server/lib/image/image-formats.ts',
      'ghost/core/server/lib/image/svg-sanitizer-extra.ts',
    ]
      .map((to) => ['service-dependencies', `${alpha}/rejected.ts`, to])
      .sort(),
  );
});

it('allows the debug tracing library without allowing sibling packages', (t) => {
  const f = fixture(t, {
    [`${alpha}/approved.js`]:
      "require('@tryghost/debug')('alpha'); require('@tryghost/debug/lib/debug');",
    [`${alpha}/rejected.ts`]: "import '@tryghost/debug-extra'; import 'debug';",
  });
  for (const name of ['@tryghost/debug', '@tryghost/debug-extra', 'debug']) {
    f.write(`node_modules/${name}/package.json`, JSON.stringify({ name, main: 'index.js' }));
    f.write(`node_modules/${name}/index.js`, 'module.exports = {};');
  }
  f.write('node_modules/@tryghost/debug/lib/debug.js', 'module.exports = () => () => {};');
  const graph = f.graph();
  assert.equal(edges(graph).filter(([from]) => from === `${alpha}/approved.js`).length, 2);
  assert.deepEqual(
    violations(graph),
    ['node_modules/@tryghost/debug-extra/index.js', 'node_modules/debug/index.js']
      .map((to) => ['service-dependencies', `${alpha}/rejected.ts`, to])
      .sort(),
  );
});

it('allows the Ghost version as a process fact without allowing sibling packages or internals', (t) => {
  const f = fixture(t, {
    [`${alpha}/approved.js`]: "require('@tryghost/version');",
    [`${alpha}/rejected.ts`]:
      "import '@tryghost/version/lib/version'; import '@tryghost/version-extra';",
  });
  for (const name of ['@tryghost/version', '@tryghost/version-extra']) {
    f.write(`node_modules/${name}/package.json`, JSON.stringify({ name, main: 'index.js' }));
    f.write(`node_modules/${name}/index.js`, 'module.exports = {};');
  }
  f.write('node_modules/@tryghost/version/lib/version.js', 'module.exports = {};');
  const graph = f.graph();
  assert.equal(edges(graph).filter(([from]) => from === `${alpha}/approved.js`).length, 1);
  assert.deepEqual(
    violations(graph),
    [
      'node_modules/@tryghost/version/lib/version.js',
      'node_modules/@tryghost/version-extra/index.js',
    ]
      .map((to) => ['service-dependencies', `${alpha}/rejected.ts`, to])
      .sort(),
  );
});

it('allows the validator and NQL strings without their siblings or internals', (t) => {
  const nqlString = 'packages/nql-string/src/index.ts';
  const nqlInternal = 'packages/nql-string/src/other.ts';
  const f = fixture(t, {
    [nqlString]: 'export {};',
    [nqlInternal]: 'export {};',
    [`${alpha}/approved.js`]:
      "require('@tryghost/validator'); require('../../../../../packages/nql-string/src/index');",
    [`${alpha}/rejected.js`]: `
      require('@tryghost/validator/lib/is-email');
      require('@tryghost/validator-extra');
      require('../../../../../packages/nql-string/src/other');
    `,
  });
  for (const name of ['@tryghost/validator', '@tryghost/validator-extra']) {
    f.write(`node_modules/${name}/package.json`, JSON.stringify({ name, main: 'index.js' }));
    f.write(`node_modules/${name}/index.js`, 'module.exports = {};');
  }
  f.write('node_modules/@tryghost/validator/lib/is-email.js', 'module.exports = {};');
  const graph = f.graph();
  assert.equal(edges(graph).filter(([from]) => from === `${alpha}/approved.js`).length, 2);
  assert.deepEqual(
    violations(graph),
    [
      'node_modules/@tryghost/validator/lib/is-email.js',
      'node_modules/@tryghost/validator-extra/index.js',
      nqlInternal,
    ]
      .map((to) => ['service-dependencies', `${alpha}/rejected.js`, to])
      .sort(),
  );
});

it('allows anything in the contracts folder, like types', (t) => {
  const contract = 'contracts/example/src/index.ts';
  const nested = 'contracts/example/src/fields/phone.ts';
  const lookalike = 'contracts-extra/example/src/index.ts';
  const f = fixture(t, {
    [contract]: 'export {};',
    [nested]: 'export {};',
    [lookalike]: 'export {};',
    [`${alpha}/approved.js`]:
      "require('../../../../../contracts/example/src/index'); require('../../../../../contracts/example/src/fields/phone');",
    [`${alpha}/rejected.js`]: "require('../../../../../contracts-extra/example/src/index');",
  });
  const graph = f.graph();
  assert.equal(edges(graph).filter(([from]) => from === `${alpha}/approved.js`).length, 2);
  assert.deepEqual(violations(graph), [
    ['service-dependencies', `${alpha}/rejected.js`, lookalike],
  ]);
});

it('allows the shared stateless helpers without allowing their siblings', (t) => {
  const approved = [
    'ghost/core/server/lib/after-commit.ts',
    'ghost/core/server/lib/db-types/count.ts',
    'ghost/core/server/lib/db-types/affected-rows.ts',
    'ghost/core/server/lib/db-types/object-id.ts',
    'ghost/core/server/lib/mailgun/mailgun-message-id.ts',
    'ghost/core/server/lib/mailgun/mailgun-error.ts',
    'framework/support/src/async/index.ts',
    'framework/support/build/async/index.js',
    'framework/support/src/collections/index.ts',
    'framework/support/build/collections/index.js',
    'framework/support/src/time/index.ts',
    'framework/support/build/time/index.js',
    'ghost/core/server/lib/member-signup-contexts.ts',
    'ghost/core/shared/errify.ts',
    'ghost/core/shared/timing-safe-string-equal.ts',
    'ghost/core/shared/machine-payments.ts',
    'packages/parse-email-address/src/index.ts',
    'packages/parse-email-address/src/mailbox.ts',
    'ghost/core/server/adapters/scheduling/get-scheduler-idempotency-key.ts',
  ];
  const rejected = [
    'ghost/core/server/adapters/scheduling/build-signed-job.ts',
    'ghost/core/server/lib/mailgun/mailgun-client.ts',
    'ghost/core/server/lib/after-commit-extra.ts',
    'ghost/core/shared/errify-extra.ts',
    'packages/parse-email-address/src/internal.ts',
    'framework/support/src/async/promise-pool.ts',
    'framework/support/src/collections/auto-filling-map.ts',
    'framework/support/src/time/clock.ts',
  ];
  const requireAll = (files: string[]) =>
    files.map((file) => `require('../../../../../${file.replace(/\.ts$/, '')}');`).join('\n');
  const f = fixture(t, {
    ...Object.fromEntries([...approved, ...rejected].map((file) => [file, 'export {};'])),
    [`${alpha}/approved.js`]: requireAll(approved),
    [`${alpha}/rejected.js`]: requireAll(rejected),
  });
  const graph = f.graph();
  assert.equal(
    edges(graph).filter(([from]) => from === `${alpha}/approved.js`).length,
    approved.length,
  );
  // Support is reached by path here to test the allowlist's patterns, which
  // framework-through-import-aliases rejects on its own.
  assert.deepEqual(
    violations(graph).filter(([rule]) => rule === 'service-dependencies'),
    rejected.map((to) => ['service-dependencies', `${alpha}/rejected.js`, to]).sort(),
  );
});

it('allows Node in-memory primitives without allowing modules that reach the machine', (t) => {
  const f = fixture(t, {
    [`${alpha}/approved.js`]: `
      require('node:assert/strict'); require('stream'); require('node:stream/promises');
      require('buffer'); require('node:timers/promises');
    `,
    [`${alpha}/rejected.js`]: `
      require('assert'); require('events'); require('url'); require('timers');
      require('node:fs'); require('os'); require('net'); require('child_process');
    `,
  });
  const graph = f.graph();
  assert.equal(edges(graph).filter(([from]) => from === `${alpha}/approved.js`).length, 5);
  assert.deepEqual(
    violations(graph).filter(([, from]) => from === `${alpha}/approved.js`),
    [],
  );
  assert.deepEqual(
    violations(graph)
      .filter(([, from]) => from === `${alpha}/rejected.js`)
      .map(([, , to]) => (to ?? '').replace(/^node:/, ''))
      .sort(),
    ['assert', 'child_process', 'events', 'fs', 'net', 'os', 'timers', 'url'],
  );
});

it('allows the cheerio slim entry required by Mentions without allowing the main entry', (t) => {
  const f = fixture(t, {
    [`${alpha}/approved.js`]: "require('cheerio/slim');",
    [`${alpha}/rejected.ts`]: "import 'cheerio';",
  });
  f.write(
    'node_modules/cheerio/package.json',
    JSON.stringify({
      name: 'cheerio',
      main: 'dist/commonjs/index.js',
      exports: { '.': './dist/commonjs/index.js', './slim': './dist/commonjs/slim.js' },
    }),
  );
  f.write('node_modules/cheerio/dist/commonjs/index.js', 'module.exports = {};');
  f.write('node_modules/cheerio/dist/commonjs/slim.js', 'module.exports = {};');
  const graph = f.graph();
  assert.ok(
    edges(graph).some(
      ([from, , to]) =>
        from === `${alpha}/approved.js` && to === 'node_modules/cheerio/dist/commonjs/slim.js',
    ),
  );
  assert.deepEqual(violations(graph), [
    ['service-dependencies', `${alpha}/rejected.ts`, 'node_modules/cheerio/dist/commonjs/index.js'],
  ]);
});

it('allows the cheerio slim ESM entry required by Mentions without allowing the ESM main entry', (t) => {
  const f = fixture(t, {
    [`${alpha}/approved.js`]: "import 'cheerio/slim';",
    [`${alpha}/rejected.ts`]: "import 'cheerio';",
  });
  f.write(
    'node_modules/cheerio/package.json',
    JSON.stringify({
      name: 'cheerio',
      type: 'module',
      main: 'dist/esm/index.js',
      exports: { '.': './dist/esm/index.js', './slim': './dist/esm/slim.js' },
    }),
  );
  f.write('node_modules/cheerio/dist/esm/index.js', 'export {};');
  f.write('node_modules/cheerio/dist/esm/slim.js', 'export {};');
  const graph = f.graph();
  assert.ok(
    edges(graph).some(
      ([from, , to]) =>
        from === `${alpha}/approved.js` && to === 'node_modules/cheerio/dist/esm/slim.js',
    ),
  );
  assert.deepEqual(violations(graph), [
    ['service-dependencies', `${alpha}/rejected.ts`, 'node_modules/cheerio/dist/esm/index.js'],
  ]);
});

it('allows the magic-link constructor required by Newsletters without allowing its siblings', (t) => {
  const approved = 'ghost/core/server/lib/magic-link/magic-link.js';
  const rejected = 'ghost/core/server/lib/magic-link/other.js';
  const f = fixture(t, {
    [`${alpha}/approved.js`]: "require('../../lib/magic-link/magic-link');",
    [`${alpha}/rejected.ts`]: "import '../../lib/magic-link/other';",
    [approved]: 'module.exports = class MagicLink {};',
    [rejected]: 'module.exports = {};',
  });
  const graph = f.graph();
  assert.ok(
    edges(graph).some(([from, , to]) => from === `${alpha}/approved.js` && to === approved),
  );
  assert.deepEqual(violations(graph), [['service-dependencies', `${alpha}/rejected.ts`, rejected]]);
});

it('allows the exact libraries required by Comments without allowing siblings', (t) => {
  const approved = [
    '@tryghost/mongo-utils',
    '@tryghost/mongo-utils/index.js',
    '@tryghost/html-to-plaintext',
    '@tryghost/html-to-plaintext/index.js',
    'handlebars',
    'handlebars/lib/index.js',
  ];
  const rejected = [
    '@tryghost/mongo-utils/other',
    '@tryghost/mongo-utils-extra',
    '@tryghost/html-to-plaintext/other',
    '@tryghost/html-to-plaintext-extra',
    'handlebars/other',
    'handlebars-extra',
  ];
  const f = fixture(t, {
    [`${alpha}/approved.js`]: approved.map((name) => `require('${name}');`).join('\n'),
    [`${alpha}/rejected.ts`]: rejected.map((name) => `import '${name}';`).join('\n'),
  });
  for (const [name, main] of [
    ['@tryghost/mongo-utils', 'index.js'],
    ['@tryghost/mongo-utils-extra', 'index.js'],
    ['@tryghost/html-to-plaintext', 'index.js'],
    ['@tryghost/html-to-plaintext-extra', 'index.js'],
    ['handlebars', 'lib/index.js'],
    ['handlebars-extra', 'index.js'],
  ]) {
    f.write(`node_modules/${name}/package.json`, JSON.stringify({ name, main }));
    f.write(`node_modules/${name}/${main}`, 'module.exports = {};');
    f.write(`node_modules/${name}/other.js`, 'module.exports = {};');
  }
  const graph = f.graph();
  assert.deepEqual(
    [
      ...new Set(
        edges(graph)
          .filter(([from]) => from === `${alpha}/approved.js`)
          .map(([, , to]) => to),
      ),
    ].sort(),
    [
      'node_modules/@tryghost/html-to-plaintext/index.js',
      'node_modules/@tryghost/mongo-utils/index.js',
      'node_modules/handlebars/lib/index.js',
    ],
  );
  assert.deepEqual(
    violations(graph),
    [
      'node_modules/@tryghost/mongo-utils/other.js',
      'node_modules/@tryghost/mongo-utils-extra/index.js',
      'node_modules/@tryghost/html-to-plaintext/other.js',
      'node_modules/@tryghost/html-to-plaintext-extra/index.js',
      'node_modules/handlebars/other.js',
      'node_modules/handlebars-extra/index.js',
    ]
      .map((to) => ['service-dependencies', `${alpha}/rejected.ts`, to])
      .sort(),
  );
});

it('allows the delivery address formatter required by Staff without allowing its siblings', (t) => {
  const approved = 'ghost/core/server/lib/mail/format-address-for-delivery.ts';
  const rejected = [
    'ghost/core/server/lib/mail/ghost-mailer.js',
    'ghost/core/server/lib/mail/format-address-for-delivery-extra.ts',
  ] as const;
  const f = fixture(t, {
    [`${alpha}/approved.js`]: "require('../../lib/mail/format-address-for-delivery');",
    [`${alpha}/rejected.ts`]:
      "import '../../lib/mail/ghost-mailer'; import '../../lib/mail/format-address-for-delivery-extra';",
    [approved]: 'export const formatAddressForDelivery = (mailbox: unknown) => mailbox;',
    [rejected[0]]: 'module.exports = class GhostMailer {};',
    [rejected[1]]: 'export {};',
  });
  const graph = f.graph();
  assert.ok(
    edges(graph).some(([from, , to]) => from === `${alpha}/approved.js` && to === approved),
  );
  assert.deepEqual(
    violations(graph),
    rejected.map((to) => ['service-dependencies', `${alpha}/rejected.ts`, to]).sort(),
  );
});

it('allows the CSS inlining helper required by Staff without allowing its siblings', (t) => {
  const approved = 'ghost/core/server/lib/email-rendering/inline-css.ts';
  // finalize.ts is itself allowed for Member welcome emails, so the rejected siblings are
  // files with no allowance of their own.
  const rejected = [
    'ghost/core/server/lib/email-rendering/inline-css-extra.ts',
    'ghost/core/server/lib/email-rendering/render.ts',
  ] as const;
  const f = fixture(t, {
    [`${alpha}/approved.js`]: "require('../../lib/email-rendering/inline-css');",
    [`${alpha}/rejected.ts`]:
      "import '../../lib/email-rendering/inline-css-extra'; import '../../lib/email-rendering/render';",
    [approved]: 'export const inlineCss = (html: string) => html;',
    [rejected[0]]: 'export {};',
    [rejected[1]]: 'export {};',
  });
  const graph = f.graph();
  assert.ok(
    edges(graph).some(([from, , to]) => from === `${alpha}/approved.js` && to === approved),
  );
  assert.deepEqual(
    violations(graph),
    rejected.map((to) => ['service-dependencies', `${alpha}/rejected.ts`, to]).sort(),
  );
});

it('allows the Koenig default nodes entry required by Member welcome emails without allowing other exports', (t) => {
  const pkg = 'koenig/kg-default-nodes';
  const f = fixture(t, {
    [`${alpha}/approved.ts`]: "import '@tryghost/kg-default-nodes';",
    [`${alpha}/rejected.ts`]: "import '@tryghost/kg-default-nodes/visibility';",
    [`${pkg}/package.json`]: JSON.stringify({
      name: '@tryghost/kg-default-nodes',
      exports: {
        '.': { source: './src/index.ts', default: './build/cjs/index.js' },
        './visibility': { source: './src/visibility.ts', default: './build/cjs/visibility.js' },
      },
    }),
    [`${pkg}/src/index.ts`]: 'export const utils = {};',
    [`${pkg}/src/visibility.ts`]: 'export const visibility = {};',
  });
  f.link(pkg, 'node_modules/@tryghost/kg-default-nodes');
  const graph = f.graph();
  assert.ok(
    edges(graph).some(
      ([from, , to]) => from === `${alpha}/approved.ts` && to === `${pkg}/src/index.ts`,
    ),
  );
  assert.deepEqual(violations(graph), [
    ['service-dependencies', `${alpha}/rejected.ts`, `${pkg}/src/visibility.ts`],
  ]);
});

it('allows the email design computation required by Member welcome emails without allowing its siblings', (t) => {
  const approved = 'ghost/core/server/lib/email-rendering/email-design.ts';
  const rejected = 'ghost/core/server/lib/email-rendering/email-design-extra.js';
  const f = fixture(t, {
    [`${alpha}/approved.js`]: "require('../../lib/email-rendering/email-design');",
    [`${alpha}/rejected.ts`]: "import '../../lib/email-rendering/email-design-extra';",
    [approved]: 'export const getEmailDesign = () => ({});',
    [rejected]: 'module.exports = {};',
  });
  const graph = f.graph();
  assert.ok(
    edges(graph).some(([from, , to]) => from === `${alpha}/approved.js` && to === approved),
  );
  assert.deepEqual(violations(graph), [['service-dependencies', `${alpha}/rejected.ts`, rejected]]);
});

it('allows the email finalizer required by Member welcome emails without allowing its siblings', (t) => {
  const approved = 'ghost/core/server/lib/email-rendering/finalize.ts';
  const rejected = 'ghost/core/server/lib/email-rendering/finalize-extra.ts';
  const f = fixture(t, {
    [`${alpha}/approved.ts`]: "import '../../lib/email-rendering/finalize';",
    [`${alpha}/rejected.ts`]: "import '../../lib/email-rendering/finalize-extra';",
    [approved]: 'export const finalize = () => ({});',
    [rejected]: 'export {};',
  });
  const graph = f.graph();
  assert.ok(
    edges(graph).some(([from, , to]) => from === `${alpha}/approved.ts` && to === approved),
  );
  assert.deepEqual(violations(graph), [['service-dependencies', `${alpha}/rejected.ts`, rejected]]);
});

it('allows the delivery address formatter required by Member welcome emails without allowing its siblings', (t) => {
  const approved = 'ghost/core/server/lib/mail/format-address-for-delivery.ts';
  const rejected = 'ghost/core/server/lib/mail/ghost-mailer.js';
  const f = fixture(t, {
    [`${alpha}/approved.ts`]: "import '../../lib/mail/format-address-for-delivery';",
    [`${alpha}/rejected.ts`]: "import '../../lib/mail/ghost-mailer';",
    [approved]: 'export const formatAddressForDelivery = () => "";',
    [rejected]: 'module.exports = class GhostMailer {};',
  });
  const graph = f.graph();
  assert.ok(
    edges(graph).some(([from, , to]) => from === `${alpha}/approved.ts` && to === approved),
  );
  assert.deepEqual(violations(graph), [['service-dependencies', `${alpha}/rejected.ts`, rejected]]);
});

it('allows each provider SDK only from its provider client, across Core and service roots', (t) => {
  const mpp = `${services}/machine-payments/adapters/mpp-adapter.ts`;
  const x402 = `${services}/machine-payments/adapters/x402-adapter.ts`;
  const stripeApi = `${services}/stripe/stripe-api.js`;
  const machineStripe = `${services}/machine-payments/stripe/payment-recorder.ts`;
  const oembed = `${services}/oembed/extract-oembed.ts`;
  const f = fixture(t, {
    [mpp]: "require('mppx/server');",
    [x402]:
      "require('@x402/core/server'); require('@x402/evm/exact/server'); require('@x402/hono'); require('hono');",
    [stripeApi]: "require('stripe');",
    [machineStripe]: "import 'stripe';",
    [oembed]: "import '@extractus/oembed-extractor';",
    // A type-only import of a provider SDK is not a dependency on it.
    [`${services}/members/types.ts`]: "import type Stripe from 'stripe';",
    // The same imports anywhere else fail, including in another file of the same
    // service, a service root and Core code outside services.
    [`${services}/machine-payments/service.ts`]: "import 'mppx/server'; import 'hono';",
    [`${services}/machine-payments/adapters/other.ts`]: "import '@x402/hono';",
    [`${services}/members/router.js`]: "require('stripe');",
    [`${services}/stripe/index.js`]: "require('stripe');",
    [`${services}/oembed/oembed-service.js`]: "require('@extractus/oembed-extractor');",
    'ghost/core/server/lib/payments.js': "require('stripe'); require('mppx/server');",
    // A package that only shares a name prefix is not a provider SDK.
    [`${services}/machine-payments/adapters/prefix.ts`]:
      "import 'stripe-extra'; import 'mppx-extra';",
  });
  for (const name of [
    'mppx',
    '@x402/core',
    '@x402/evm',
    '@x402/hono',
    'hono',
    'stripe',
    '@extractus/oembed-extractor',
    'stripe-extra',
    'mppx-extra',
  ]) {
    f.write(
      `node_modules/${name}/package.json`,
      JSON.stringify({
        name,
        main: 'index.js',
        exports: { '.': './index.js', './server': './server.js', './exact/server': './server.js' },
      }),
    );
    f.write(`node_modules/${name}/index.js`, 'module.exports = {};');
    f.write(`node_modules/${name}/server.js`, 'module.exports = {};');
  }
  const graph = f.graph('ghost/core');
  const provider = (from: string, to: string) => ['specialist-dependencies', from, to];
  assert.deepEqual(
    violations(graph),
    [
      provider(`${services}/machine-payments/service.ts`, 'node_modules/mppx/server.js'),
      provider(`${services}/machine-payments/service.ts`, 'node_modules/hono/index.js'),
      provider(
        `${services}/machine-payments/adapters/other.ts`,
        'node_modules/@x402/hono/index.js',
      ),
      provider(`${services}/members/router.js`, 'node_modules/stripe/index.js'),
      provider(`${services}/stripe/index.js`, 'node_modules/stripe/index.js'),
      provider(
        `${services}/oembed/oembed-service.js`,
        'node_modules/@extractus/oembed-extractor/index.js',
      ),
      provider('ghost/core/server/lib/payments.js', 'node_modules/stripe/index.js'),
      provider('ghost/core/server/lib/payments.js', 'node_modules/mppx/server.js'),
      [
        'service-dependencies',
        `${services}/machine-payments/adapters/prefix.ts`,
        'node_modules/stripe-extra/index.js',
      ],
      [
        'service-dependencies',
        `${services}/machine-payments/adapters/prefix.ts`,
        'node_modules/mppx-extra/index.js',
      ],
    ].sort(),
  );
  assert.equal(
    edges(graph).filter(
      ([from]) =>
        from !== undefined && [mpp, x402, stripeApi, machineStripe, oembed].includes(from),
    ).length,
    8,
  );
});

it('allows specialist dependencies only from their owning files and folders', (t) => {
  const csv = `${services}/content-import/csv/parse.ts`;
  const importer = 'ghost/core/server/data/importer/importers/importer-revue.js';
  const oembed = `${services}/oembed/nested/extract.ts`;
  const limits = `${services}/limits.ts`;
  const workspaceEntry = 'packages/limit-service/src/index.ts';
  const f = fixture(t, {
    [csv]: "import 'papaparse';",
    [importer]: "require('papaparse');",
    [oembed]: "import 'jsonrepair'; import 'chrono-node';",
    [limits]: "import '../../../../packages/limit-service/src/index';",
    [workspaceEntry]: 'export {};',
    // Owned elsewhere: another file in the same service, another service, Core
    // code outside services and a service root.
    [`${services}/content-import/import/rows.ts`]: "import 'papaparse';",
    [`${services}/members/parse.js`]: "require('jsonrepair');",
    'ghost/core/server/lib/dates.js': "require('chrono-node');",
    [`${services}/members/index.js`]: "require('../../../../../packages/limit-service/src/index');",
    // A type-only import is not a dependency.
    [`${services}/members/types.ts`]: "import type Papa from 'papaparse';",
  });
  for (const name of ['papaparse', 'jsonrepair', 'chrono-node']) {
    f.write(`node_modules/${name}/package.json`, JSON.stringify({ name, main: 'index.js' }));
    f.write(`node_modules/${name}/index.js`, 'module.exports = {};');
  }
  const graph = f.graph('ghost/core');
  assert.deepEqual(
    violations(graph),
    [
      [`${services}/content-import/import/rows.ts`, 'node_modules/papaparse/index.js'],
      [`${services}/members/parse.js`, 'node_modules/jsonrepair/index.js'],
      ['ghost/core/server/lib/dates.js', 'node_modules/chrono-node/index.js'],
      [`${services}/members/index.js`, workspaceEntry],
    ]
      .map(([from, to]) => ['specialist-dependencies', from, to])
      .sort(),
  );
  assert.equal(
    edges(graph).filter(
      ([from]) => from !== undefined && [csv, importer, oembed, limits].includes(from),
    ).length,
    5,
  );
});

it('allows the API framework only from the API and web layers', (t) => {
  const entry = 'packages/api-framework/src/index.ts';
  const endpoint = 'ghost/core/server/api/endpoints/posts.js';
  const routes = 'ghost/core/server/web/api/endpoints/admin/routes.js';
  const f = fixture(t, {
    [entry]: 'export {};',
    [endpoint]: "require('../../../../../packages/api-framework/src/index');",
    [routes]: "require('../../../../../../../packages/api-framework/src/index');",
    [`${services}/webhooks/serialize.js`]:
      "require('../../../../../packages/api-framework/src/index');",
    'ghost/core/server/lib/frames.js': "require('../../../../packages/api-framework/src/index');",
  });
  const graph = f.graph('ghost/core');
  assert.deepEqual(
    violations(graph),
    [`${services}/webhooks/serialize.js`, 'ghost/core/server/lib/frames.js']
      .map((from) => ['specialist-dependencies', from, entry])
      .sort(),
  );
  assert.equal(
    edges(graph).filter(([from, , to]) => [endpoint, routes].includes(from ?? '') && to === entry)
      .length,
    2,
  );
});

it('keeps a file owner when it is converted between JavaScript and TypeScript', (t) => {
  // The specialist list names the comment model as comment.js.
  const converted = 'ghost/core/server/models/comment.ts';
  const sibling = 'ghost/core/server/models/comment-extra.ts';
  const f = fixture(t, {
    [converted]: "import 'sanitize-html';",
    [sibling]: "import 'sanitize-html';",
  });
  f.write('node_modules/sanitize-html/package.json', '{"name":"sanitize-html","main":"index.js"}');
  f.write('node_modules/sanitize-html/index.js', 'module.exports = {};');
  const graph = f.graph('ghost/core');
  assert.equal(edges(graph).filter(([from]) => from === converted).length, 1);
  assert.deepEqual(violations(graph), [
    ['specialist-dependencies', sibling, 'node_modules/sanitize-html/index.js'],
  ]);
});

it('allows HTTP framework packages only in the web layer', (t) => {
  const owners = [
    'ghost/core/server/web/members/app.js',
    'ghost/core/frontend/web/site.js',
    'ghost/core/shared/express.js',
  ];
  const others = [`${services}/members/members-api.js`, 'ghost/core/server/lib/router.js'];
  const packages = ['express', 'body-parser', 'cookies', 'on-headers', 'cors', 'multer'];
  const source = packages.map((name) => `require('${name}');`).join('\n');
  const f = fixture(t, Object.fromEntries([...owners, ...others].map((file) => [file, source])));
  for (const name of packages) {
    f.write(`node_modules/${name}/package.json`, JSON.stringify({ name, main: 'index.js' }));
    f.write(`node_modules/${name}/index.js`, 'module.exports = {};');
  }
  const graph = f.graph('ghost/core');
  assert.equal(
    edges(graph).filter(([from]) => owners.includes(from ?? '')).length,
    owners.length * packages.length,
  );
  assert.deepEqual(
    violations(graph),
    others
      .flatMap((from) =>
        packages.map((name) => ['specialist-dependencies', from, `node_modules/${name}/index.js`]),
      )
      .sort(),
  );
});

it('rejects outside dependencies, own roots and unresolved imports without folder or package-prefix escapes', (t) => {
  const imports = {
    'require.ts': "require('../../../shared/config');",
    'static.ts': "import '../../../shared/config';",
    'dynamic.ts': "import('../../../shared/config');",
    'reexport.ts': "export {enabled} from '../../../shared/config';",
    'nested/index.ts': "import '../../../../shared/config';",
    'test/helper.ts': "import '../../../../shared/config';",
    'build/helper.ts': "import '../../../../shared/config';",
    'built/helper.ts': "import '../../../../shared/config';",
    'dist/helper.ts': "import '../../../../shared/config';",
    'sibling.ts': "import '../alpha-extra/helper';",
    'package.ts': "import '@tryghost/errors-extra';",
    'security-package.ts': "import '@tryghost/security-extra';",
    'shared.ts': "import '../../lib/db-types/other';",
  };
  const f = fixture(t, {
    ...Object.fromEntries(
      Object.entries(imports).map(([file, source]) => [`${alpha}/${file}`, source]),
    ),
    [`${alpha}/index.ts`]: 'export {};',
    [`${alpha}/own.ts`]: "import './index';",
    [`${alpha}/missing.ts`]: "import '@tryghost/tpl';",
    [`${alpha}/implementation.ts`]: "import './test/helper';",
    [`${services}/alpha-extra/helper.ts`]: 'export {};',
    'ghost/core/server/lib/db-types/other.ts': 'export {};',
    'node_modules/@tryghost/errors-extra/package.json': '{"main":"index.js"}',
    'node_modules/@tryghost/errors-extra/index.js': 'module.exports = {};',
    'node_modules/@tryghost/security-extra/package.json': '{"main":"index.js"}',
    'node_modules/@tryghost/security-extra/index.js': 'module.exports = {};',
  });
  const graph = f.graph();
  assert.deepEqual(
    graph.summary.violations
      .filter(({ rule }) => rule.name === 'service-dependencies')
      .map(({ from }) => from)
      .sort(),
    Object.keys(imports)
      .map((file) => `${alpha}/${file}`)
      .sort(),
  );
  assert.ok(
    violations(graph).some(
      ([rule, from, to]) =>
        rule === 'service-own-root' && from === `${alpha}/own.ts` && to === `${alpha}/index.ts`,
    ),
  );
  assert.ok(
    violations(graph).some(
      ([rule, from]) => rule === 'service-unresolved' && from === `${alpha}/missing.ts`,
    ),
  );
  assert.ok(
    edges(graph).some(
      ([from, , to]) => from === `${alpha}/implementation.ts` && to === `${alpha}/test/helper.ts`,
    ),
  );
});

it('preserves source edges and violations after adjacent TypeScript emission', (t) => {
  const sources = {
    [config]: 'export const enabled = true;',
    [`${alpha}/index.ts`]: 'export {};',
    [`${alpha}/helper.ts`]: 'export const helper = true;',
    [`${alpha}/implementation.ts`]:
      "import '../../../shared/config.js'; import './index.js'; import './helper.js';",
  };
  const f = fixture(t, {
    ...sources,
    [`${alpha}/authored.js`]: "require('../../../shared/config.js');",
  });
  const before = f.graph();
  assert.deepEqual(violations(before), [
    ['service-dependencies', `${alpha}/authored.js`, config],
    ['service-dependencies', `${alpha}/implementation.ts`, config],
    ['service-own-root', `${alpha}/implementation.ts`, `${alpha}/index.ts`],
  ]);
  assert.ok(
    edges(before).some(
      ([from, specifier, to]) =>
        from === `${alpha}/implementation.ts` &&
        specifier === './helper.js' &&
        to === `${alpha}/helper.ts`,
    ),
  );
  for (const [file, source] of Object.entries(sources)) {
    const compiled = ts.transpileModule(source, {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, sourceMap: true },
    });
    f.write(file.replace(/\.ts$/, '.js'), compiled.outputText);
    assert.ok(compiled.sourceMapText);
    f.write(file.replace(/\.ts$/, '.js.map'), compiled.sourceMapText);
  }
  const after = f.graph();
  assert.deepEqual(edges(after), edges(before));
  assert.deepEqual(violations(after), violations(before));
});

it('rejects committed JavaScript beside TypeScript of the same name, which the scan skips as build output', (t) => {
  const f = fixture(t, {
    [`${alpha}/index.ts`]: 'export {};',
    [`${alpha}/implementation.ts`]: 'export {};',
    // Node loads these instead of the TypeScript beside them.
    [`${alpha}/index.js`]: "require('../../../shared/config');",
    [`${alpha}/implementation.js`]: "require('../../../shared/config');",
  });
  const git = (...args: string[]) => {
    const result = spawnSync('git', args, { cwd: f.root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  // The scan skips both files, so it reports no violation.
  assert.deepEqual(violations(f.graph()), []);
  // Uncommitted build output is expected and passes.
  const built = f.lint();
  assert.equal(built.status, 0, built.stderr);
  git('init', '-q');
  git('add', 'ghost');
  const committed = f.lint();
  assert.equal(committed.status, 1, committed.stderr);
  for (const file of ['index', 'implementation']) {
    assert.match(
      committed.stderr,
      new RegExp(`committed build output: ${alpha}/${file}\\.js sits beside ${alpha}/${file}\\.ts`),
    );
  }
  // The commit hook passes only the staged files and still reports it.
  const staged = f.lint([`${alpha}/implementation.js`]);
  assert.equal(staged.status, 1, staged.stderr);
  git('rm', '-q', '--cached', `${alpha}/index.js`, `${alpha}/implementation.js`);
  assert.equal(f.lint().status, 0);
  for (const file of ['index', 'implementation']) {
    rmSync(path.join(f.root, `${alpha}/${file}.js`));
  }
  // Only the pairs the scan skips count: a .tsx file emits .js, never .mjs or .cjs.
  f.write(`${alpha}/view.tsx`, 'export {};');
  f.write(`${alpha}/view.mjs`, 'export {};');
  f.write(`${alpha}/view.cjs`, '');
  f.write(`${alpha}/module.mts`, 'export {};');
  f.write(`${alpha}/module.mjs`, 'export {};');
  git('add', 'ghost');
  assert.deepEqual(committedBuildOutput(f.root), [
    { file: `${alpha}/module.mjs`, source: `${alpha}/module.mts` },
  ]);
});

it('keeps shared modules from importing Core, bootstrap or another module’s internals, and only bootstrap and other shared modules start them', (t) => {
  const f = fixture(t, {
    'ghost/shared/limits/index.ts': "import '../flags/index.ts'; export const limits = {};",
    // Bootstrap passes in what Foundation builds; a module may import only its types.
    'ghost/shared/limits/policy.ts': "import '../../../framework/foundation/src/index.ts';",
    'ghost/shared/limits/config.ts': "import '../../core/shared/config.ts';",
    'ghost/shared/limits/compose.ts': "import type { Options } from '../../bootstrap/index.ts';",
    'ghost/shared/limits/peek.ts': "import '../flags/internal.ts';",
    'ghost/shared/flags/index.ts': 'export {};',
    'ghost/shared/flags/internal.ts': 'export {};',
    'framework/foundation/src/index.ts': 'export {};',
    'ghost/bootstrap/index.ts': "import '../shared/limits/index.ts'; export type Options = {};",
    'ghost/core/server/lib/typed.ts': "import type {} from '../../../shared/limits/index.ts';",
    'ghost/core/server/lib/runtime.js': "require('../../../shared/limits/index.ts');",
  });
  const result = f.lint();
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(
    diagnosticLines(result.stderr),
    [
      'error foundation-composition-only: ghost/shared/limits/policy.ts → framework/foundation/src/index.ts',
      'error framework-through-import-aliases: ghost/shared/limits/policy.ts → framework/foundation/src/index.ts',
      'error shared-modules-receive-dependencies: ghost/shared/limits/compose.ts → ghost/bootstrap/index.ts',
      'error shared-modules-receive-dependencies: ghost/shared/limits/config.ts → ghost/core/shared/config.ts',
      'error shared-modules-receive-dependencies: ghost/shared/limits/peek.ts → ghost/shared/flags/internal.ts',
      'error shared-modules-started-by-bootstrap: ghost/core/server/lib/runtime.js → ghost/shared/limits/index.ts',
    ].sort(),
  );
  for (const file of [
    'ghost/shared/limits/policy.ts',
    'ghost/shared/limits/config.ts',
    'ghost/shared/limits/compose.ts',
    'ghost/shared/limits/peek.ts',
    'ghost/core/server/lib/runtime.js',
  ]) {
    rmSync(path.join(f.root, file));
  }
  const clean = f.lint();
  assert.equal(clean.status, 0, clean.stderr);
});

it('lets only bootstrap import Better Auth’s module root at runtime while it is in Core', (t) => {
  const f = fixture(t, {
    'ghost/core/server/auth/better-auth/index.ts': 'export const betterAuth = {};',
    'ghost/bootstrap/better-auth.ts': "import '../core/server/auth/better-auth/index.ts';",
    'ghost/core/legacy-registry/index.ts':
      "import type {} from '../server/auth/better-auth/index.ts';",
    'ghost/core/server/lib/runtime.js': "require('../auth/better-auth/index.ts');",
  });
  const result = f.lint();
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(diagnosticLines(result.stderr), [
    'error shared-modules-started-by-bootstrap: ghost/core/server/lib/runtime.js → ghost/core/server/auth/better-auth/index.ts',
  ]);
  rmSync(path.join(f.root, 'ghost/core/server/lib/runtime.js'));
  const clean = f.lint();
  assert.equal(clean.status, 0, clean.stderr);
});

it('lets code outside a shared module reach it only through its index.ts, types included', (t) => {
  const f = fixture(t, {
    'ghost/shared/limits/index.ts': "import './policy.ts'; export const limits = {};",
    'ghost/shared/limits/policy.ts': 'export type Policy = {};',
    'ghost/bootstrap/index.ts': "import '../shared/limits/index.ts';",
    'ghost/bootstrap/peek.ts': "import '../shared/limits/policy.ts';",
    'ghost/core/server/lib/typed.ts': "import type {} from '../../../shared/limits/index.ts';",
    'ghost/core/server/lib/peek.ts':
      "import type { Policy } from '../../../shared/limits/policy.ts';",
  });
  const result = f.lint();
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(
    diagnosticLines(result.stderr),
    [
      'error shared-modules-through-index: ghost/bootstrap/peek.ts → ghost/shared/limits/policy.ts',
      'error shared-modules-through-index: ghost/core/server/lib/peek.ts → ghost/shared/limits/policy.ts',
    ].sort(),
  );
  rmSync(path.join(f.root, 'ghost/bootstrap/peek.ts'));
  rmSync(path.join(f.root, 'ghost/core/server/lib/peek.ts'));
  const clean = f.lint();
  assert.equal(clean.status, 0, clean.stderr);
});

it('keeps clients, their tests and declaration files included, from importing shared modules or bootstrap, and lets them import contracts', (t) => {
  const f = fixture(t, {
    'ghost/shared/limits/index.ts': 'export const limits = {}; export type Limit = {};',
    'ghost/shared/limits/types.d.ts': 'export type Policy = {};',
    // Shared modules and bootstrap are scanned whole, test/ folders included.
    'ghost/shared/limits/test/fixture.d.ts': 'export type Fixture = {};',
    'ghost/bootstrap/test/helper.ts': 'export const helper = {};',
    'ghost/bootstrap/index.ts': 'export type Options = {};',
    'contracts/limits/src/index.ts': 'export type Limit = {};',
    'clients/admin/src/runtime.ts': "import '../../../ghost/shared/limits/index.ts';",
    'clients/admin/src/typed.ts':
      "import type { Limit } from '../../../ghost/shared/limits/index.ts';",
    'clients/admin/src/boot.ts':
      "import type { Options } from '../../../ghost/bootstrap/index.ts';",
    // Client tests and authored declarations are scanned, at either end.
    'clients/admin/test/unit/limits.test.ts': "import '../../../../ghost/shared/limits/index.ts';",
    'clients/admin/src/globals.d.ts':
      "import type { Limit } from '../../../ghost/shared/limits/index.ts';",
    'clients/admin/src/policy.ts':
      "import type { Policy } from '../../../ghost/shared/limits/types.d.ts';",
    'clients/admin/src/fixture.ts':
      "export type { Fixture } from '../../../ghost/shared/limits/test/fixture.d.ts';",
    'clients/admin/src/helper.ts': "import '../../../ghost/bootstrap/test/helper.ts';",
    'clients/admin/src/contract.ts':
      "import type { Limit } from '../../../contracts/limits/src/index.ts';",
    'clients/admin/test/unit/contract.test.ts':
      "import type { Limit } from '../../../../contracts/limits/src/index.ts';",
  });
  const result = f.lint();
  assert.equal(result.status, 1, result.stderr);
  const rejected = [
    'clients/admin/src/boot.ts → ghost/bootstrap/index.ts',
    'clients/admin/src/fixture.ts → ghost/shared/limits/test/fixture.d.ts',
    'clients/admin/src/globals.d.ts → ghost/shared/limits/index.ts',
    'clients/admin/src/helper.ts → ghost/bootstrap/test/helper.ts',
    'clients/admin/src/policy.ts → ghost/shared/limits/types.d.ts',
    'clients/admin/src/runtime.ts → ghost/shared/limits/index.ts',
    'clients/admin/src/typed.ts → ghost/shared/limits/index.ts',
    'clients/admin/test/unit/limits.test.ts → ghost/shared/limits/index.ts',
  ];
  assert.deepEqual(
    diagnosticLines(result.stderr),
    [
      ...rejected.map((edge) => `error clients-not-shared-modules-or-bootstrap: ${edge}`),
      // These files are private to the module as well.
      'error shared-modules-through-index: clients/admin/src/fixture.ts → ghost/shared/limits/test/fixture.d.ts',
      'error shared-modules-through-index: clients/admin/src/policy.ts → ghost/shared/limits/types.d.ts',
    ].sort(),
  );
  for (const edge of rejected) {
    rmSync(path.join(f.root, edge.split(' → ')[0]!));
  }
  const clean = f.lint();
  assert.equal(clean.status, 0, clean.stderr);
});

it('lets public app tests, which are not bundled, load the custom field value rules', (t) => {
  const metafields = 'contracts/metafield-types/src/index.ts';
  const f = fixture(t, {
    [metafields]: 'export const rules = {};',
    'clients/portal/src/fields.ts': `import '../../../${metafields}';`,
    'clients/portal/test/unit/fields.test.ts': `import '../../../../${metafields}';`,
    'clients/portal/src/fields.test.ts': `import '../../../${metafields}';`,
    // Only a test file's own ending counts, not .test. inside a longer name.
    'clients/portal/src/page.test.controller.ts': `import '../../../${metafields}';`,
  });
  const result = f.lint();
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(diagnosticLines(result.stderr), [
    `error public-apps-not-field-rules: clients/portal/src/fields.ts → ${metafields}`,
    `error public-apps-not-field-rules: clients/portal/src/page.test.controller.ts → ${metafields}`,
  ]);
});

it('rejects runtime import cycles in shared modules, including one dependency-cruiser records through type-only imports', (t) => {
  const f = fixture(t, {
    // Each runtime import also has a type-only return, which dependency-cruiser
    // finds first when it records the import's cycle.
    'ghost/shared/a/index.ts':
      "import '../b/index.ts'; import type {} from '../c/index.ts'; export const a = {};",
    'ghost/shared/b/index.ts':
      "import '../c/index.ts'; import type {} from '../a/index.ts'; export const b = {};",
    'ghost/shared/c/index.ts':
      "import '../a/index.ts'; import type {} from '../b/index.ts'; export const c = {};",
    // Files of one module count too, test/ folders included.
    'ghost/shared/limits/index.ts': "import './policy.ts'; export const limits = {};",
    'ghost/shared/limits/policy.ts': "import './index.ts';",
    'ghost/shared/k/index.ts': "import '../l/index.ts'; export const k = {};",
    'ghost/shared/l/index.ts': "import './test/helper.ts'; export const l = {};",
    'ghost/shared/l/test/helper.ts': "import '../../k/index.ts';",
    'ghost/shared/zelf/index.ts': "import './index.ts'; export const zelf = {};",
    // Declarations run nothing, even when they import each other.
    'ghost/shared/labs/a.d.ts': "import { B } from './b'; export interface A { b: B }",
    'ghost/shared/labs/b.d.ts': "import { A } from './a'; export interface B { a: A }",
    // Closed by a type-only import, so nothing runs in a cycle.
    'ghost/shared/flags/index.ts':
      "import '../labs/index.ts'; export const flags = {}; export type Flag = {};",
    'ghost/shared/labs/index.ts': "import type { Flag } from '../flags/index.ts';",
  });
  const result = f.lint();
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(
    result.stderr
      .trim()
      .split('\n')
      .map((line) => line.replace(/ import each other.*/, '')),
    [
      'error shared-modules-no-runtime-cycles: ghost/shared/a/index.ts, ghost/shared/b/index.ts, ghost/shared/c/index.ts',
      'error shared-modules-no-runtime-cycles: ghost/shared/k/index.ts, ghost/shared/l/index.ts, ghost/shared/l/test/helper.ts',
      'error shared-modules-no-runtime-cycles: ghost/shared/limits/index.ts, ghost/shared/limits/policy.ts',
      'error shared-modules-no-runtime-cycles: ghost/shared/zelf/index.ts imports itself at runtime. Remove the import.',
    ],
  );
  f.write('ghost/shared/c/index.ts', "import type {} from '../a/index.ts'; export const c = {};");
  f.write('ghost/shared/limits/policy.ts', "import type {} from './index.ts';");
  f.write('ghost/shared/l/test/helper.ts', "import type {} from '../../k/index.ts';");
  f.write('ghost/shared/zelf/index.ts', 'export const zelf = {};');
  const clean = f.lint();
  assert.equal(clean.status, 0, clean.stderr);
});

it('requires an index.ts file in every shared module folder', (t) => {
  const f = fixture(t, {
    'ghost/shared/limits/index.ts': 'export const limits = {};',
    'ghost/shared/limits/README.md': '# Limits',
    'ghost/shared/notes/README.md': '# Notes',
    'ghost/shared/data/fields.json': '{}',
    // A directory named index.ts is not an entry file.
    'ghost/shared/mail/index.ts/sender.ts': 'export {};',
    'ghost/shared/README.md': '# Shared modules',
    'ghost/shared/flags/policy.ts': 'export {};',
    'ghost/elsewhere/index.ts': 'export const linked = {};',
    // The scan records the link's target, outside ghost/shared/, so the clients
    // rule cannot see this import. The links themselves fail instead.
    'clients/admin/src/linked.ts': "import '../../../ghost/shared/linked/index.ts';",
  });
  // A linked module folder, and a module whose index.ts is a link.
  f.link('ghost/elsewhere', 'ghost/shared/linked');
  f.link('ghost/elsewhere/index.ts', 'ghost/shared/flags/index.ts');
  const result = f.lint();
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(
    result.stderr
      .trim()
      .split('\n')
      .map((line) => line.replace(/ (has no index\.ts file|is a symlink)\..*/, '')),
    [
      'error shared-module-entry: ghost/shared/data/',
      'error shared-module-entry: ghost/shared/mail/',
      'error shared-module-entry: ghost/shared/notes/',
      'error shared-module-symlink: ghost/shared/flags/index.ts',
      'error shared-module-symlink: ghost/shared/linked',
    ],
  );
  for (const folder of ['data', 'linked', 'mail', 'notes', 'flags/index.ts']) {
    rmSync(path.join(f.root, 'ghost/shared', folder), { recursive: true, force: true });
  }
  f.write('ghost/shared/flags/index.ts', 'export const flags = {};');
  rmSync(path.join(f.root, 'clients/admin/src/linked.ts'));
  const clean = f.lint();
  assert.equal(clean.status, 0, clean.stderr);
});

it('lets only a shared module root call defineModule, and any file import its types', (t) => {
  const support = 'framework/support';
  const f = fixture(t, {
    // Resolve the alias as Ghost does: an unresolved import loses its type-only label.
    'ghost/package.json': JSON.stringify({
      name: 'ghost',
      imports: { '#support/*': '@tryghost/support/*' },
    }),
    [`${support}/package.json`]: JSON.stringify({
      name: '@tryghost/support',
      type: 'module',
      exports: {
        './module': {
          source: './src/module/index.ts',
          types: './build/module/index.d.ts',
          default: './build/module/index.js',
        },
      },
    }),
    [`${support}/src/module/index.ts`]:
      'export const defineModule = () => ({}); export type Module = {};',
    'ghost/shared/limits/index.ts': "import '#support/module'; export const limits = {};",
    'ghost/shared/limits/policy.ts': "import '#support/module';",
    'ghost/core/server/lib/module.ts': "import '#support/module';",
    // Types are not a defineModule call, so any file may import them.
    'ghost/shared/limits/types.ts': "import type { Module } from '#support/module';",
    'ghost/core/server/lib/types.ts': "import type { Module } from '#support/module';",
  });
  f.link(support, 'ghost/node_modules/@tryghost/support');
  const result = f.lint();
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(
    diagnosticLines(result.stderr),
    [
      'error define-module-in-shared-roots: ghost/core/server/lib/module.ts → framework/support/src/module/index.ts',
      'error define-module-in-shared-roots: ghost/shared/limits/policy.ts → framework/support/src/module/index.ts',
    ].sort(),
  );
  rmSync(path.join(f.root, 'ghost/shared/limits/policy.ts'));
  rmSync(path.join(f.root, 'ghost/core/server/lib/module.ts'));
  const clean = f.lint();
  assert.equal(clean.status, 0, clean.stderr);
});

it('rejects committed build output in shared modules, which Node loads like Core', (t) => {
  const f = fixture(t, {
    'ghost/shared/limits/index.ts': 'export {};',
    // Emitted beside index.ts, as tsc does; the scan skips it like Core's.
    'ghost/shared/limits/index.js': "require('../../core/shared/config.ts');",
    'ghost/core/shared/config.ts': 'export {};',
  });
  const built = f.lint();
  assert.equal(built.status, 0, built.stderr);
  for (const args of [
    ['init', '-q'],
    ['add', 'ghost'],
  ]) {
    const result = spawnSync('git', args, { cwd: f.root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  const committed = f.lint();
  assert.equal(committed.status, 1, committed.stderr);
  assert.match(
    committed.stderr,
    /committed build output: ghost\/shared\/limits\/index\.js sits beside ghost\/shared\/limits\/index\.ts/,
  );
});

for (const stem of ['ghost/bootstrap/index', 'ghost/bin/validate-adapters']) {
  it(`skips uncommitted build output in ${path.dirname(stem)} and rejects it once committed`, (t) => {
    const f = fixture(t, {
      [`${stem}.ts`]: 'export {};',
      // Emitted beside the TypeScript, as tsc does when Ghost compiles in place.
      [`${stem}.js`]: "require('#support/module');",
    });
    const built = f.lint();
    assert.equal(built.status, 0, built.stderr);
    for (const args of [
      ['init', '-q'],
      ['add', 'ghost'],
    ]) {
      const result = spawnSync('git', args, { cwd: f.root, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
    }
    const committed = f.lint();
    assert.equal(committed.status, 1, committed.stderr);
    assert.match(
      committed.stderr,
      new RegExp(`committed build output: ${stem}\\.js sits beside ${stem}\\.ts`),
    );
  });
}

it('fails instead of passing when Git cannot list the tracked files', (t) => {
  const f = fixture(t, { [`${alpha}/index.ts`]: 'export {};' });
  // Not a repository: nothing is committed, so there is nothing to check.
  assert.deepEqual(committedBuildOutput(f.root), []);
  assert.equal(f.lint().status, 0);
  // A repository Git refuses to read must not look the same as a clean one.
  f.write('.git', 'not a gitfile');
  assert.throws(
    () => committedBuildOutput(f.root),
    /Could not list tracked files \(git exit \d+\)/,
  );
  const refused = f.lint();
  assert.equal(refused.status, 1, refused.stderr);
  assert.match(refused.stderr, /Could not list tracked files/);
});

it('resolves the approved workspace export to source without a build and keeps other exports restricted', (t) => {
  const workspace = 'packages/parse-email-address';
  const mailbox = `${workspace}/src/mailbox.ts`;
  const f = fixture(t, {
    [`${alpha}/implementation.ts`]: `
      import '@tryghost/parse-email-address/mailbox';
      import '@tryghost/errors';
    `,
    [`${alpha}/other.ts`]: "import '@tryghost/parse-email-address/other';",
    [`${alpha}/private.ts`]: "import '@tryghost/parse-email-address/private';",
    [`${workspace}/package.json`]: JSON.stringify({
      name: '@tryghost/parse-email-address',
      type: 'module',
      exports: {
        './mailbox': {
          types: './build/mailbox.d.ts',
          source: './src/mailbox.ts',
          default: './build/mailbox.js',
        },
        './other': { source: './src/other.ts', default: './build/other.js' },
      },
    }),
    [mailbox]: 'export const parseMailbox = () => null;',
    [`${workspace}/build/mailbox.d.ts`]: 'export declare const parseMailbox: () => null;',
    [`${workspace}/src/other.ts`]: 'export const other = true;',
    [`${workspace}/private.js`]: 'module.exports = {};',
    'node_modules/@tryghost/errors/package.json': JSON.stringify({
      name: '@tryghost/errors',
      exports: { '.': { types: './index.d.ts', default: './index.js' } },
    }),
    'node_modules/@tryghost/errors/index.d.ts': 'export declare class GhostError {}',
    'node_modules/@tryghost/errors/index.js': 'module.exports = {};',
  });
  f.link(workspace, 'node_modules/@tryghost/parse-email-address');
  const before = f.graph();
  assert.ok(
    edges(before).some(
      ([from, specifier, to]) =>
        from === `${alpha}/implementation.ts` &&
        specifier === '@tryghost/parse-email-address/mailbox' &&
        to === mailbox,
    ),
  );
  assert.ok(
    edges(before).some(
      ([, specifier, to]) =>
        specifier === '@tryghost/errors' && to === 'node_modules/@tryghost/errors/index.js',
    ),
  );
  assert.deepEqual(violations(before), [
    ['service-dependencies', `${alpha}/other.ts`, `${workspace}/src/other.ts`],
    ['service-dependencies', `${alpha}/private.ts`, '@tryghost/parse-email-address/private'],
    ['service-unresolved', `${alpha}/private.ts`, '@tryghost/parse-email-address/private'],
  ]);
  f.write(`${workspace}/build/mailbox.js`, 'export const parseMailbox = () => null;');
  f.write(`${workspace}/build/other.js`, 'export const other = true;');
  const after = f.graph();
  assert.deepEqual(edges(after), edges(before));
  assert.deepEqual(violations(after), violations(before));
});

it('preserves app boundaries and the test-selector allowance after workspace exports resolve', (t) => {
  const f = fixture(t, {
    'clients/shade/src/forbidden.ts': "import '@tryghost/admin-x-framework/helpers';",
    'clients/admin-x-framework/src/forbidden.ts': "import '@tryghost/activitypub/api';",
    'clients/admin-x-framework/src/root.ts': "import '@tryghost/activitypub';",
    'clients/portal/src/forbidden.ts': "import '@tryghost/shade/primitives';",
    'clients/portal/src/test-data.ts': "import '@tryghost/test-data';",
    'clients/portal/src/selectors.ts': "import '@tryghost/test-data/selectors/member';",
  });
  for (const [name, directory, subpath, target] of [
    ['@tryghost/admin-x-framework', 'clients/admin-x-framework', './helpers', 'helpers.ts'],
    ['@tryghost/activitypub', 'clients/activitypub', './api', 'index.ts'],
    ['@tryghost/shade', 'clients/shade', './primitives', 'primitives.ts'],
    ['@tryghost/test-data', 'packages/testing/test-data', '.', 'index.ts'],
  ] as const) {
    f.write(
      `${directory}/package.json`,
      JSON.stringify({
        name,
        exports: {
          [subpath]: {
            source: `./src/${target}`,
            default: `./build/${target.replace('.ts', '.js')}`,
          },
          ...(name === '@tryghost/test-data' ? { './selectors/*': './src/selectors/*.ts' } : {}),
          ...(name === '@tryghost/activitypub'
            ? {
                '.': { import: './dist/activitypub.js', require: './dist/activitypub.umd.cjs' },
              }
            : {}),
        },
      }),
    );
    f.write(`${directory}/src/${target}`, 'export {};');
    f.link(directory, `node_modules/${name}`);
  }
  f.write('packages/testing/test-data/src/selectors/member.ts', 'export const member = "member";');
  const graph = f.graph('clients');
  const expected = [
    [
      'framework-not-feature-apps',
      'clients/admin-x-framework/src/forbidden.ts',
      'clients/activitypub/src/index.ts',
    ],
    [
      'framework-not-feature-apps',
      'clients/admin-x-framework/src/root.ts',
      '@tryghost/activitypub',
    ],
    [
      'no-test-data-in-production-source',
      'clients/portal/src/test-data.ts',
      'packages/testing/test-data/src/index.ts',
    ],
    [
      'public-apps-not-admin-libs',
      'clients/portal/src/forbidden.ts',
      'clients/shade/src/primitives.ts',
    ],
    ['shade-is-leaf', 'clients/shade/src/forbidden.ts', 'clients/admin-x-framework/src/helpers.ts'],
  ];
  assert.deepEqual(violations(graph), expected);
  assert.ok(
    edges(graph).some(
      ([from, , to]) =>
        from === 'clients/portal/src/selectors.ts' &&
        to === 'packages/testing/test-data/src/selectors/member.ts',
    ),
  );
  const output = 'clients/activitypub/dist/activitypub.js';
  f.write(output, "import '../../../packages/output-only/index.js';");
  f.write('clients/activitypub/dist/unreferenced.js', 'export {};');
  f.write('packages/output-only/index.js', 'export {};');
  const built = f.graph('clients');
  assert.deepEqual(
    violations(built),
    expected.map(([rule, from, to]) => [rule, from, to === '@tryghost/activitypub' ? output : to]),
  );
  assert.ok(
    edges(built).some(
      ([from, specifier, to]) =>
        from === 'clients/admin-x-framework/src/root.ts' &&
        specifier === '@tryghost/activitypub' &&
        to === output,
    ),
  );
  assert.deepEqual(built.modules.find(({ source }) => source === output)?.dependencies, []);
  assert.ok(!built.modules.some(({ source }) => source === 'packages/output-only/index.js'));
  assert.ok(
    !built.modules.some(({ source }) => source === 'clients/activitypub/dist/unreferenced.js'),
  );
});

it('invalidates cached boundary checks and fixture tests when their configuration changes', () => {
  const root = JSON.parse(readFileSync(path.join(repository, 'package.json'), 'utf8'));
  assert.ok(root.nx.targets['lint:boundaries'].inputs.includes(`{workspaceRoot}/${resolver}`));
  for (const input of [
    'ghost/core/**/*',
    'ghost/bootstrap/**/*',
    'ghost/bin/**/*',
    'ghost/shared/**/*',
    'ghost/package.json',
    'packages/**/*',
    'contracts/**/*',
    'framework/**/*',
    'koenig/**/*',
    '.dependency-cruiser-known-violations.json',
    'tools/scripts/lib/dependency-boundaries.ts',
    'tools/configs/oxlint/legacy-services.ts',
    'tools/scripts/ci/check-boundaries.ts',
  ]) {
    assert.ok(root.nx.targets['lint:boundaries'].inputs.includes(`{workspaceRoot}/${input}`));
  }
  // The commit hook routes a staged file in each scanned Ghost root to the
  // boundary check. lint-staged loads its config from the repository root.
  const files = [
    'ghost/bootstrap/x.ts',
    'ghost/bin/x.ts',
    'ghost/shared/x/x.ts',
    'framework/x/test/x.ts',
  ];
  const hook = JSON.parse(
    spawnSync(
      process.execPath,
      [
        '-e',
        `const hook = require('./.lintstagedrc.cjs');
        console.log(JSON.stringify(Object.entries(hook).map(([glob, command]) =>
          [glob, String(command(${JSON.stringify(files)}.map((file) => require('path').resolve(file))))])));`,
      ],
      { cwd: repository, encoding: 'utf8' },
    ).stdout,
  ) as [string, string][];
  for (const file of files) {
    assert.ok(
      hook.some(
        ([glob, command]) =>
          picomatch.isMatch(file, glob, { dot: true }) && command.includes('pnpm lint:boundaries'),
      ),
      `${file} is not routed to the boundary check`,
    );
  }
  assert.equal(root.scripts['lint:boundaries'], 'node tools/scripts/ci/check-boundaries.ts');
  assert.equal(root.nx.targets['lint:boundaries'].options.command, root.scripts['lint:boundaries']);
  const scripts = JSON.parse(
    readFileSync(path.join(repository, 'tools/scripts/package.json'), 'utf8'),
  );
  assert.ok(
    scripts.nx.namedInputs.serviceDependencyContracts.includes(
      '{workspaceRoot}/.dependency-cruiser.cjs',
    ),
  );
  for (const target of ['test', 'test:unit']) {
    assert.ok(scripts.nx.targets[target].inputs.includes('serviceDependencyContracts'));
  }
});
