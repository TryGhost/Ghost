import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import errors from '@tryghost/errors';
import { createSharedModule, lock, wiredFiles } from '../create-shared-module.ts';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const requireRoot = createRequire(path.join(repo, 'package.json'));
// Not the README's example name, so generating that example leaves these tests passing.
const name = 'gx-fixture-module';
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function copy(root: string, file: string) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  cpSync(path.join(repo, file), path.join(root, file));
}

// The real files the generator edits, so a change to them that breaks an anchor fails here.
function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'gx-shared-module-'));
  roots.push(root);
  for (const file of [...wiredFiles, '.oxfmtrc.json']) {
    copy(root, file);
  }
  mkdirSync(path.join(root, 'ghost/test/unit/shared'), { recursive: true });
  return root;
}

function read(root: string, file: string) {
  return readFileSync(path.join(root, file), 'utf8');
}

function snapshot(root: string) {
  return wiredFiles.map((file) => read(root, file));
}

function run(cwd: string, binary: string, args: string[]) {
  const result = spawnSync(process.execPath, [binary, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, FORCE_COLOR: undefined, NO_COLOR: '1' },
  });
  assert.ifError(result.error);
  return result;
}

function success(result: ReturnType<typeof run>) {
  assert.equal(result.status, 0, result.stdout + result.stderr);
}

test('creates the module, its test and its README', () => {
  const root = fixture();
  const { created } = createSharedModule({ name, rootDir: root });
  assert.deepEqual(created, [
    `ghost/shared/${name}/index.ts`,
    `ghost/shared/${name}/${name}.ts`,
    `ghost/test/unit/shared/${name}/${name}.test.ts`,
    `ghost/shared/${name}/README.md`,
  ]);
  assert.match(
    read(root, created[0]!),
    /export const gxFixtureModule = defineModule<\s*GxFixtureModuleDependencies,\s*GxFixtureModule,?\s*>\(\s*'GxFixtureModule',\s*\{\s*create: \(dependencies: GxFixtureModuleDependencies\) =>\s*new GxFixtureModule\(dependencies\),\s*\},?\s*\);/,
  );
  assert.match(read(root, created[1]!), /logging: Logger;/);
});

test('starts the module in startShared() and returns its interface', () => {
  const root = fixture();
  createSharedModule({ name, rootDir: root });
  const source = read(root, 'ghost/bootstrap/shared.ts');
  assert.match(source, /^import \{ gxFixtureModule \} from '\.\.\/shared\/gx-fixture-module';$/m);
  assert.match(source, /readonly gxFixtureModule: typeof gxFixtureModule;/);
  assert.match(source, /\?\?= \{[^}]*\bgxFixtureModule,?\s*\}/);
  assert.match(
    source,
    /const gxFixtureModuleInterface = await modules\.gxFixtureModule\.start\(\{\s*logging: provideLogger\(\),?\s*\}\);/,
  );
  assert.match(source, /return \{[^}]*\bgxFixtureModule: gxFixtureModuleInterface[^}]*\};\n\}/);
});

test('adds the module to SiteDependencies and SharedDependencies', () => {
  const root = fixture();
  createSharedModule({ name, rootDir: root });
  const source = read(root, 'ghost/core/site-dependencies.ts');
  assert.match(
    source,
    /^import type \{ GxFixtureModule \} from '\.\.\/shared\/gx-fixture-module';$/m,
  );
  assert.match(
    source,
    /export type SiteDependencies = \{[^}]*readonly gxFixtureModule: GxFixtureModule;\n\};/,
  );
  assert.match(source, /SharedDependencies = Pick<\s*SiteDependencies,[^>]*'gxFixtureModule'\s*>/);
});

test('registers the module in registerShared(), which boot and the test setups call', () => {
  const root = fixture();
  createSharedModule({ name, rootDir: root });
  const source = read(root, 'ghost/core/composition/index.ts');
  assert.match(source, /type Registered = Pick<\s*SiteDependencies,[^>]*'gxFixtureModule'\s*>/);
  assert.match(
    source,
    /export function registerShared\(shared: SharedDependencies\): void \{[^}]*register\('gxFixtureModule', shared\.gxFixtureModule\);\n\}/,
  );
});

test('requires the compiled module in the release', () => {
  const root = fixture();
  createSharedModule({ name, rootDir: root });
  assert.match(
    read(root, 'ghost/scripts/pack.mts'),
    /const requiredFiles = \[[^\]]*'shared\/gx-fixture-module\/index\.js',/,
  );
});

test('lists the module in the index', () => {
  const root = fixture();
  createSharedModule({ name, rootDir: root });
  assert.match(
    read(root, 'ghost/shared/README.md'),
    // The last row of the index table, with an empty Provides cell.
    /\| \[`gx-fixture-module`\]\(gx-fixture-module\/README\.md\) +\| +\|\n\n/,
  );
});

test('wires a second module after the first, and the output stays formatted', () => {
  const root = fixture();
  createSharedModule({ name, rootDir: root });
  const { created, edited } = createSharedModule({ name: 'gx-second-fixture', rootDir: root });
  assert.match(
    read(root, 'ghost/bootstrap/shared.ts'),
    /\?\?= \{[^}]*\bgxFixtureModule,\s*gxSecondFixture,?\s*\}/,
  );
  assert.match(
    read(root, 'ghost/core/composition/index.ts'),
    /register\('gxSecondFixture', shared\.gxSecondFixture\);/,
  );
  const oxfmt = path.join(path.dirname(requireRoot.resolve('oxfmt/package.json')), 'bin/oxfmt');
  success(run(root, oxfmt, ['--check', ...created, ...edited]));
});

test('wires another module after one whose long name the formatter wraps', () => {
  const root = fixture();
  const long = 'member-signup-verification-policy-engine-for-sites';
  createSharedModule({ name: long, rootDir: root });
  // The formatter has spread the long module's register() call over several lines.
  assert.match(
    read(root, 'ghost/core/composition/index.ts'),
    /register\(\n\s+'memberSignupVerificationPolicyEngineForSites',/,
  );
  const { created, edited } = createSharedModule({ name: 'gx-second-fixture', rootDir: root });
  for (const file of edited) {
    assert.match(read(root, file), /gxSecondFixture|gx-second-fixture/, file);
    assert.match(
      read(root, file),
      /memberSignupVerificationPolicyEngineForSites|member-signup-verification-policy-engine-for-sites/,
      file,
    );
  }
  const oxfmt = path.join(path.dirname(requireRoot.resolve('oxfmt/package.json')), 'bin/oxfmt');
  success(run(root, oxfmt, ['--check', ...created, ...edited]));
});

test('refuses to run while another run holds the checkout, and changes nothing', () => {
  const root = fixture();
  const before = snapshot(root);
  const unlock = lock(root);
  try {
    assert.throws(
      () => createSharedModule({ name, rootDir: root }),
      /Another gx generate shared-module run \(process \d+\) is changing this checkout\. Run this again when it finishes\. If no run is active, delete \S+\.lock\./,
    );
    // Another checkout has its own lock.
    createSharedModule({ name, rootDir: fixture() });
  } finally {
    unlock();
  }
  assert.deepEqual(snapshot(root), before);
  assert.equal(existsSync(path.join(root, `ghost/shared/${name}`)), false);
  createSharedModule({ name, rootDir: root });
});

// Starts one process per name at the same moment, each generating into root.
async function overlapping(root: string, moduleNames: string[]) {
  const generator = fileURLToPath(new URL('../create-shared-module.ts', import.meta.url));
  const at = Date.now() + 1000;
  return Promise.all(
    moduleNames.map(
      (moduleName) =>
        new Promise<{ name: string; status: number | null; stderr: string }>((resolve) => {
          const child = spawn(
            process.execPath,
            [
              '--input-type=module',
              '-e',
              `const { createSharedModule } = await import(${JSON.stringify(generator)});
while (Date.now() < ${at});
try {
  createSharedModule({ name: ${JSON.stringify(moduleName)}, rootDir: ${JSON.stringify(root)} });
} catch (error) {
  process.stderr.write(error.message);
  process.exitCode = 1;
}`,
            ],
            { stdio: ['ignore', 'ignore', 'pipe'] },
          );
          let stderr = '';
          child.stderr.on('data', (chunk) => (stderr += chunk));
          child.on('close', (status) => resolve({ name: moduleName, status, stderr }));
        }),
    ),
  );
}

function assertWired(root: string, moduleName: string) {
  const camel = moduleName.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
  assert.ok(existsSync(path.join(root, `ghost/shared/${moduleName}/index.ts`)), moduleName);
  assert.ok(existsSync(path.join(root, `ghost/test/unit/shared/${moduleName}`)), moduleName);
  assert.match(read(root, 'ghost/bootstrap/shared.ts'), new RegExp(`modules\\.${camel}\\.start`));
  assert.match(read(root, 'ghost/core/site-dependencies.ts'), new RegExp(`readonly ${camel}:`));
  assert.match(
    read(root, 'ghost/core/composition/index.ts'),
    new RegExp(`register\\(\\s*'${camel}'`),
  );
  assert.ok(read(root, 'ghost/scripts/pack.mts').includes(`'shared/${moduleName}/index.js'`));
  assert.ok(read(root, 'ghost/shared/README.md').includes(`(${moduleName}/README.md)`));
}

test('overlapping runs with different names keep every module that succeeds', async () => {
  const root = fixture();
  createSharedModule({ name, rootDir: root });
  const results = await overlapping(root, ['gx-first-run', 'gx-second-run', 'gx-third-run']);
  for (const result of results) {
    if (result.status === 0) {
      continue;
    }
    // A run that overlapped another refused before changing anything, and says why.
    assert.match(result.stderr, /Another gx generate shared-module run .* Run this again/);
    assert.equal(existsSync(path.join(root, `ghost/shared/${result.name}`)), false);
    createSharedModule({ name: result.name, rootDir: root });
  }
  assert.ok(results.some((result) => result.status === 0));
  for (const moduleName of [name, 'gx-first-run', 'gx-second-run', 'gx-third-run']) {
    assertWired(root, moduleName);
  }
});

test('overlapping runs with one name leave the winner whole', async () => {
  const root = fixture();
  createSharedModule({ name, rootDir: root });
  const results = await overlapping(root, ['gx-same-run', 'gx-same-run', 'gx-same-run']);
  assert.equal(results.filter((result) => result.status === 0).length, 1, JSON.stringify(results));
  for (const result of results.filter(({ status }) => status !== 0)) {
    assert.match(result.stderr, /Another gx generate shared-module run|already exists/);
  }
  assertWired(root, name);
  assertWired(root, 'gx-same-run');
  assert.equal(
    read(root, 'ghost/scripts/pack.mts').split(`'shared/gx-same-run/index.js'`).length,
    2,
  );
});

test('the generated root passes the shared-module-shape rule', () => {
  const root = fixture();
  const { created } = createSharedModule({ name, rootDir: root });
  copy(root, '.oxlintrc.json');
  copy(root, '.dependency-cruiser.cjs');
  copy(root, 'tools/scripts/ci/service-dependency-resolver.mjs');
  cpSync(path.join(repo, 'tools/configs/oxlint'), path.join(root, 'tools/configs/oxlint'), {
    recursive: true,
    filter: (source) => !source.includes('node_modules'),
  });
  symlinkSync(path.join(repo, 'node_modules'), path.join(root, 'node_modules'));
  symlinkSync(
    path.join(repo, 'tools/configs/oxlint/node_modules'),
    path.join(root, 'tools/configs/oxlint/node_modules'),
  );
  const oxlint = path.join(path.dirname(requireRoot.resolve('oxlint/package.json')), 'bin/oxlint');
  success(run(root, oxlint, ['--deny-warnings', created[0]!]));
  writeFileSync(
    path.join(root, created[0]!),
    read(root, created[0]!) + 'export const extra = 1;\n',
  );
  const invalid = run(root, oxlint, ['--deny-warnings', created[0]!]);
  assert.equal(invalid.status, 1, invalid.stdout + invalid.stderr);
  assert.match(invalid.stdout, /shared-module-shape/);
});

test('rejects invalid and reserved names without changing files', () => {
  const root = fixture();
  const before = snapshot(root);
  for (const invalid of [
    '',
    '../escape',
    'Upper',
    'under_score',
    'double--dash',
    '123',
    'a'.repeat(101),
  ]) {
    assert.throws(
      () => createSharedModule({ name: invalid, rootDir: root }),
      /Invalid shared module name/,
    );
  }
  for (const reserved of [
    'new',
    'await',
    'index',
    'define-module',
    'to-string',
    'has-own-property',
  ]) {
    assert.throws(
      () => createSharedModule({ name: reserved, rootDir: root }),
      /reserved|every object inherits/,
    );
  }
  assert.deepEqual(snapshot(root), before);
  assert.equal(existsSync(path.join(root, 'ghost/shared/new')), false);
});

test('refuses an existing module, test or clashing name without changing files', () => {
  const root = fixture();
  mkdirSync(path.join(root, 'ghost/shared/existing'));
  writeFileSync(path.join(root, 'ghost/shared/existing/index.ts'), 'keep');
  mkdirSync(path.join(root, 'ghost/test/unit/shared/test-only'));
  const before = snapshot(root);
  assert.throws(() => createSharedModule({ name: 'existing', rootDir: root }), /already exists/);
  assert.throws(() => createSharedModule({ name: 'test-only', rootDir: root }), /already exists/);
  // SiteDependencies already holds the logger as logging.
  assert.throws(
    () => createSharedModule({ name: 'logging', rootDir: root }),
    /already uses the name/,
  );
  assert.equal(read(root, 'ghost/shared/existing/index.ts'), 'keep');
  assert.deepEqual(snapshot(root), before);
});

test('writes nothing when a file it edits no longer has the shape it expects', () => {
  const root = fixture();
  const file = 'ghost/scripts/pack.mts';
  writeFileSync(path.join(root, file), read(root, file).replaceAll("'shared/", "'lib/"));
  const before = snapshot(root);
  assert.throws(
    () => createSharedModule({ name, rootDir: root }),
    /Cannot wire the module into ghost\/scripts\/pack\.mts.*by hand/,
  );
  assert.deepEqual(snapshot(root), before);
  assert.equal(existsSync(path.join(root, `ghost/shared/${name}`)), false);
  assert.equal(existsSync(path.join(root, `ghost/test/unit/shared/${name}`)), false);
});

test('gx routes shared module generation and prints what it leaves to the author', () => {
  const root = fixture();
  for (const file of [
    'cli.ts',
    'create-shared-module.ts',
    'create-service.ts',
    'run-ghost-command.ts',
    'package.json',
  ]) {
    copy(root, `tools/gx/${file}`);
  }
  copy(root, 'tools/configs/oxlint/legacy-services.ts');
  copy(root, 'tools/configs/oxlint/package.json');
  for (const modules of ['tools/gx/node_modules', 'tools/configs/oxlint/node_modules']) {
    symlinkSync(path.join(repo, modules), path.join(root, modules));
  }
  const cli = path.join(root, 'tools/gx/cli.ts');
  const result = run(tmpdir(), cli, ['generate', 'shared-module', name]);
  success(result);
  for (const file of wiredFiles) {
    assert.ok(result.stdout.includes(`  ${file}`), file);
  }
  assert.match(result.stdout, /\.github\/CODEOWNERS/);
  assert.match(result.stdout, /does not edit CODEOWNERS/);
  assert.match(result.stdout, /tools\/gx\/package\.json/);
  assert.match(result.stdout, /pnpm dev:up[\s\S]*pnpm dev:down/);
  assert.ok(existsSync(path.join(root, `ghost/shared/${name}/index.ts`)));
  for (const args of [[], ['Bad_Name'], ['valid', 'extra'], ['valid', '--unknown']]) {
    assert.equal(run(tmpdir(), cli, ['generate', 'shared-module', ...args]).status, 1);
  }
  const help = run(tmpdir(), cli, ['generate', 'shared-module', '--help']);
  success(help);
  assert.match(help.stdout, /Usage: pnpm gx generate shared-module <name>/);
});

// Makes the generator's writes to one wired file fail, as a full disk or a
// permission error would, whoever runs the tests.
function failWrites(
  target: string,
  fail: (data: unknown) => 'truncate' | 'refuse' | undefined,
  generate: () => void,
) {
  const fs = createRequire(import.meta.url)('node:fs') as typeof import('node:fs');
  const write = fs.writeFileSync;
  const failing: typeof write = (file, data, options) => {
    const how = file === target ? fail(data) : undefined;
    if (how === 'truncate') {
      write(file, '');
    }
    if (how) {
      throw Object.assign(new errors.InternalServerError({ message: `${how} failed` }), {
        code: how === 'truncate' ? 'ENOSPC' : 'EACCES',
      });
    }
    return write(file, data, options);
  };
  mock.method(fs, 'writeFileSync', failing);
  // The generator imports writeFileSync by name, which follows fs only once synced.
  syncBuiltinESMExports();
  try {
    generate();
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
  }
}

test('restores every file it wrote when a later wiring write fails', () => {
  const root = fixture();
  const before = snapshot(root);
  // Fails only the last wired write, after the module files and the earlier wired files.
  failWrites(
    path.join(root, wiredFiles.at(-1)!),
    (data) => (data === before.at(-1) ? undefined : 'refuse'),
    () => assert.throws(() => createSharedModule({ name, rootDir: root }), /refuse failed/),
  );
  assert.deepEqual(snapshot(root), before);
  assert.equal(existsSync(path.join(root, `ghost/shared/${name}`)), false);
  assert.equal(existsSync(path.join(root, `ghost/test/unit/shared/${name}`)), false);
  // The checkout is as it was, so the generator runs again.
  createSharedModule({ name, rootDir: root });
});

test('restores a wired file that a failed write left partly written', () => {
  const root = fixture();
  const before = snapshot(root);
  failWrites(
    path.join(root, wiredFiles.at(-1)!),
    (data) => (data === before.at(-1) ? undefined : 'truncate'),
    () => assert.throws(() => createSharedModule({ name, rootDir: root }), /truncate failed/),
  );
  assert.deepEqual(snapshot(root), before);
  assert.equal(existsSync(path.join(root, `ghost/shared/${name}`)), false);
});

test('keeps the original of a file it cannot restore and says where', () => {
  const root = fixture();
  const before = snapshot(root);
  const stderr = mock.method(process.stderr, 'write', () => true);
  try {
    // The write truncates the file and the restore fails too.
    failWrites(
      path.join(root, wiredFiles.at(-1)!),
      (data) => (data === before.at(-1) ? 'refuse' : 'truncate'),
      () => assert.throws(() => createSharedModule({ name, rootDir: root }), /truncate failed/),
    );
  } finally {
    stderr.mock.restore();
  }
  const message = String(stderr.mock.calls.at(-1)?.arguments[0]);
  const saved = /Its original is in (\S+)\.\n$/.exec(message)?.[1];
  assert.ok(saved, message);
  roots.push(path.dirname(saved));
  assert.equal(readFileSync(saved, 'utf8'), before.at(-1));
});
