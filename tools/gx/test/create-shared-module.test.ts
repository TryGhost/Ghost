import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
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
// Fixtures copy the current checkout, including any modules the author just generated.
const wiring = wiredFiles
  .map((file) => read(repo, file))
  .join('\n')
  .toLowerCase()
  .replaceAll('-', '');
function unusedName(base: string) {
  let candidate = base;
  for (let n = 2; wiring.includes(candidate.replaceAll('-', '')); n++) {
    candidate = `${base}${n}`;
  }
  const camel = candidate.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
  return { name: candidate, camel, pascal: camel[0]!.toUpperCase() + camel.slice(1) };
}
const { name, camel, pascal } = unusedName('gx-fixture-module');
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
  execFileSync('git', ['init', '--quiet'], { cwd: root });
  for (const file of [...wiredFiles, '.oxfmtrc.json', '.gitignore']) {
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
  const entry = read(root, created[0]!);
  assert.ok(entry.includes(`export const ${camel} = defineModule<`));
  assert.ok(entry.includes(`new ${pascal}(dependencies)`));
  assert.match(read(root, created[1]!), /logging: Logger;/);
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['ls-files', '--error-unmatch', '--', ...created], { cwd: root });
});

test('refuses ignored output or an unreadable Git checkout without writing', () => {
  const root = fixture();
  const before = snapshot(root);
  function refuses(candidate: string, diagnostic: string) {
    assert.throws(
      () => createSharedModule({ name: candidate, rootDir: root }),
      (error: Error) => error.message.includes(diagnostic),
    );
    assert.deepEqual(snapshot(root), before);
    assert.equal(existsSync(path.join(root, `ghost/shared/${candidate}`)), false);
    assert.equal(existsSync(path.join(root, `ghost/test/unit/shared/${candidate}`)), false);
  }
  refuses('coverage-policy', 'ghost/shared/coverage-policy/index.ts');
  const readme = `ghost/shared/${name}/README.md`;
  writeFileSync(path.join(root, '.git/info/exclude'), `/${readme}\n`);
  refuses(name, readme);
  writeFileSync(path.join(root, '.git/config'), '[invalid config\n');
  refuses(name, 'git check-ignore');
});

test('starts the module in startShared() and returns its interface', () => {
  const root = fixture();
  createSharedModule({ name, rootDir: root });
  const source = read(root, 'ghost/bootstrap/shared.ts');
  assert.ok(source.includes(`import { ${camel} } from '../shared/${name}'`));
  assert.ok(source.includes(`readonly ${camel}: typeof ${camel}`));
  assert.match(source, new RegExp(String.raw`\?\?= \{[^}]*\b${camel},?\s*\}`));
  assert.match(
    source,
    new RegExp(
      String.raw`const ${camel}Interface =\s*await modules\.${camel}\.start\(\{\s*logging: provideLogger\(\),?\s*\}\);`,
    ),
  );
  assert.match(source, new RegExp(String.raw`return \{[^}]*\b${camel}: ${camel}Interface[^}]*\}`));
});

test('adds the module to SiteDependencies and SharedDependencies', () => {
  const root = fixture();
  createSharedModule({ name, rootDir: root });
  const source = read(root, 'ghost/core/site-dependencies.ts');
  assert.ok(source.includes(`import type { ${pascal} } from '../shared/${name}'`));
  assert.ok(source.includes(`readonly ${camel}: ${pascal};`));
  assert.match(
    source,
    new RegExp(String.raw`SharedDependencies = Pick<\s*SiteDependencies,[^>]*'${camel}'\s*>`),
  );
});

test('registers the module in registerShared(), which boot and the test setups call', () => {
  const root = fixture();
  createSharedModule({ name, rootDir: root });
  const source = read(root, 'ghost/core/legacy-registry/index.ts');
  assert.match(
    source,
    new RegExp(String.raw`type Registered = Pick<\s*SiteDependencies,[^>]*'${camel}'\s*>`),
  );
  assert.match(
    source,
    new RegExp(String.raw`function registerShared\([^}]+register\('${camel}', shared\.${camel}\);`),
  );
});

test('requires the compiled module in the release', () => {
  const root = fixture();
  const file = 'ghost/scripts/pack.mts';
  // Neither the release requirement nor its meaning depends on the author's comments or quotes.
  writeFileSync(
    path.join(root, file),
    read(root, file)
      .replaceAll("// tsc's output: bootstrap builds", '// Keep the compiled entry for')
      .replace("'shared/mail/index.js'", '"shared/mail/index.js" /* packaged mail */'),
  );
  chmodSync(path.join(root, file), 0o775);
  createSharedModule({ name, rootDir: root });
  assert.equal(statSync(path.join(root, file)).mode & 0o777, 0o775);
  const pack = read(root, file);
  assert.match(
    pack,
    new RegExp(String.raw`const requiredFiles = \[[^\]]*'shared/${name}/index\.js',`),
  );
  assert.ok(pack.includes('// Keep the compiled entry for'));
  assert.ok(pack.includes('/* packaged mail */'));
});

test('lists the module in the index', () => {
  const root = fixture();
  createSharedModule({ name, rootDir: root });
  assert.match(
    read(root, 'ghost/shared/README.md'),
    // The last row of the index table, with an empty Provides cell.
    new RegExp(`\\| \\[\`${name}\`\\]\\(${name}/README\\.md\\) +\\| +\\|\\n\\n`),
  );
});

test('wires another module after one whose long name the formatter wraps', () => {
  const root = fixture();
  const long = unusedName('member-signup-verification-policy-engine-for-sites');
  createSharedModule({ name: long.name, rootDir: root });
  // The formatter has spread the long module's register() call over several lines.
  assert.match(
    read(root, 'ghost/core/legacy-registry/index.ts'),
    new RegExp(String.raw`register\(\n\s+'${long.camel}',`),
  );
  const { created, edited } = createSharedModule({ name, rootDir: root });
  assertWired(root, long.name);
  assertWired(root, name);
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

function assertWired(root: string, moduleName: string) {
  const key = moduleName.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
  assert.ok(existsSync(path.join(root, `ghost/shared/${moduleName}/index.ts`)), moduleName);
  assert.ok(existsSync(path.join(root, `ghost/test/unit/shared/${moduleName}`)), moduleName);
  assert.match(read(root, 'ghost/bootstrap/shared.ts'), new RegExp(`modules\\.${key}\\.start`));
  assert.match(read(root, 'ghost/core/site-dependencies.ts'), new RegExp(`readonly ${key}:`));
  assert.match(
    read(root, 'ghost/core/legacy-registry/index.ts'),
    new RegExp(`register\\(\\s*'${key}'`),
  );
  assert.ok(read(root, 'ghost/scripts/pack.mts').includes(`'shared/${moduleName}/index.js'`));
  assert.ok(read(root, 'ghost/shared/README.md').includes(`(${moduleName}/README.md)`));
}

test('an overlapping process with another temp directory cannot overwrite the holder', () => {
  const root = fixture();
  const other = unusedName('gx-second-run').name;
  const temp = mkdtempSync(path.join(root, 'child-temp-'));
  const generator = new URL('../create-shared-module.ts', import.meta.url).href;
  const fs = createRequire(import.meta.url)('node:fs') as typeof import('node:fs');
  const mkdir = fs.mkdirSync;
  const refusals: string[] = [];
  // Creating the module folder signals that this run owns it. Do not let the
  // holder proceed until both child processes have attempted generation and exited.
  const hook = mock.method(fs, 'mkdirSync', (dir: string) => {
    mkdir(dir);
    if (dir !== path.join(root, `ghost/shared/${name}`)) {
      return;
    }
    for (const contender of [name, other]) {
      const child = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `import { createSharedModule } from ${JSON.stringify(generator)};
         createSharedModule({ name: process.argv[1], rootDir: process.argv[2] });`,
          contender,
          root,
        ],
        { encoding: 'utf8', env: { ...process.env, TMPDIR: temp }, timeout: 60_000 },
      );
      assert.ifError(child.error);
      assert.equal(child.status, 1, child.stderr);
      assert.ok(
        child.stderr.includes(`Another gx generate shared-module run (process ${process.pid})`),
        child.stderr,
      );
      refusals.push(contender);
    }
  });
  syncBuiltinESMExports();
  try {
    createSharedModule({ name, rootDir: root });
  } finally {
    hook.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(refusals, [name, other]);
  assert.equal(existsSync(path.join(root, `ghost/shared/${other}`)), false);
  assertWired(root, name);
  createSharedModule({ name: other, rootDir: root });
  assertWired(root, name);
  assertWired(root, other);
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
  // A module whose class is named after a global such as Error fails the lint, which is
  // why the generator refuses such names.
  writeFileSync(
    path.join(root, created[0]!),
    read(root, created[0]!).replace('export const extra = 1;\n', '').replaceAll(pascal, 'Error'),
  );
  const native = run(root, oxlint, ['--deny-warnings', created[0]!]);
  assert.equal(native.status, 1, native.stdout + native.stderr);
  assert.match(native.stdout, /no-native-error/);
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
    'error',
    'to-string',
    'has-own-property',
  ]) {
    assert.throws(
      () => createSharedModule({ name: reserved, rootDir: root }),
      /reserved|every object inherits|JavaScript global/,
    );
  }
  assert.deepEqual(snapshot(root), before);
  assert.equal(existsSync(path.join(root, 'ghost/shared/new')), false);
});

test('wires a module whose names appear only in comments', () => {
  const root = fixture();
  const file = 'ghost/bootstrap/shared.ts';
  writeFileSync(path.join(root, file), `// ${camel}\n/** ${pascal} */\n${read(root, file)}`);
  createSharedModule({ name, rootDir: root });
  assertWired(root, name);
});

test('refuses an existing module, test or clashing name without changing files', () => {
  const root = fixture();
  mkdirSync(path.join(root, 'ghost/shared/existing'));
  writeFileSync(path.join(root, 'ghost/shared/existing/index.ts'), 'keep');
  mkdirSync(path.join(root, 'ghost/test/unit/shared/test-only'));
  const file = 'ghost/bootstrap/shared.ts';
  writeFileSync(path.join(root, file), `${read(root, file)}\nconst marker = '/* ${camel} */';\n`);
  const before = snapshot(root);
  assert.throws(() => createSharedModule({ name: 'existing', rootDir: root }), /already exists/);
  assert.throws(() => createSharedModule({ name: 'test-only', rootDir: root }), /already exists/);
  assert.throws(() => createSharedModule({ name, rootDir: root }), /already uses the name/);
  assert.equal(existsSync(path.join(root, `ghost/shared/${name}`)), false);
  assert.equal(existsSync(path.join(root, `ghost/test/unit/shared/${name}`)), false);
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
  const pack = read(root, file);
  for (const unknown of [
    pack.replaceAll("'shared/", "'lib/"),
    `${pack}\nconst requiredFiles = [];`,
  ]) {
    writeFileSync(path.join(root, file), unknown);
    const before = snapshot(root);
    assert.throws(
      () => createSharedModule({ name, rootDir: root }),
      /Cannot wire the module into ghost\/scripts\/pack\.mts.*by hand/,
    );
    assert.deepEqual(snapshot(root), before);
    assert.equal(existsSync(path.join(root, `ghost/shared/${name}`)), false);
    assert.equal(existsSync(path.join(root, `ghost/test/unit/shared/${name}`)), false);
  }
});

test('refuses bootstrap bindings and return types it cannot wire before writing', () => {
  const root = fixture();
  const file = 'ghost/bootstrap/shared.ts';
  const bootstrap = read(root, file);
  for (const [source, diagnostic] of [
    [
      bootstrap
        .replace('{ provideLogger }', '{ provideLogger as bootLogger }')
        .replaceAll('provideLogger()', 'bootLogger()'),
      /provideLogger/,
    ],
    [bootstrap.replace('{ provideLogger }', '{ type provideLogger }'), /provideLogger/],
    [
      bootstrap.replace(
        'Promise<SharedDependencies>',
        "Promise<Pick<SharedDependencies, 'limits' | 'mail'>>",
      ),
      /SharedDependencies/,
    ],
    [
      bootstrap.replace(
        'as ModulesSlot',
        'as { [modulesKey]?: { limits: typeof limits; mail: typeof mail } }',
      ),
      /ModulesSlot/,
    ],
  ] as const) {
    writeFileSync(path.join(root, file), source);
    const before = snapshot(root);
    assert.throws(() => createSharedModule({ name, rootDir: root }), diagnostic);
    assert.deepEqual(snapshot(root), before);
    assert.equal(existsSync(path.join(root, `ghost/shared/${name}`)), false);
    assert.equal(existsSync(path.join(root, `ghost/test/unit/shared/${name}`)), false);
  }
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

// Files the generator leaves beside a wired file only while it runs.
function leftovers(root: string) {
  return wiredFiles
    .flatMap((file) => ['.gx-new', '.gx-original'].map((suffix) => `${file}${suffix}`))
    .filter((file) => existsSync(path.join(root, file)));
}

// Makes the generator's renames fail where fail() says, as a full disk or a permission
// error would, whoever runs the tests.
function failRenames(fail: (from: string, to: string) => boolean, generate: () => void) {
  const fs = createRequire(import.meta.url)('node:fs') as typeof import('node:fs');
  const rename = fs.renameSync;
  const failing: typeof rename = (from, to) => {
    if (fail(String(from), String(to))) {
      throw Object.assign(new errors.InternalServerError({ message: 'rename failed' }), {
        code: 'EACCES',
      });
    }
    return rename(from, to);
  };
  mock.method(fs, 'renameSync', failing);
  // The generator imports renameSync by name, which follows fs only once synced.
  syncBuiltinESMExports();
  try {
    generate();
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
  }
}

test('restores every file it replaced when a later replacement fails', () => {
  const root = fixture();
  const before = snapshot(root);
  const last = path.join(root, wiredFiles.at(-1)!);
  // Fails only the last replacement, after the module files and the earlier wired files.
  failRenames(
    (from, to) => to === last && from.endsWith('.gx-new'),
    () => assert.throws(() => createSharedModule({ name, rootDir: root }), /rename failed/),
  );
  assert.deepEqual(snapshot(root), before);
  assert.deepEqual(leftovers(root), []);
  assert.equal(existsSync(path.join(root, `ghost/shared/${name}`)), false);
  assert.equal(existsSync(path.join(root, `ghost/test/unit/shared/${name}`)), false);
  // The checkout is as it was, so the generator runs again.
  createSharedModule({ name, rootDir: root });
});

test('keeps the original of a file it cannot restore and says where', () => {
  const root = fixture();
  const before = snapshot(root);
  const first = path.join(root, wiredFiles[0]!);
  const last = path.join(root, wiredFiles.at(-1)!);
  const stderr = mock.method(process.stderr, 'write', () => true);
  try {
    // The last replacement fails, and so does putting the first file back.
    failRenames(
      (from, to) =>
        (to === last && from.endsWith('.gx-new')) ||
        (to === first && from.endsWith('.gx-original')),
      () => assert.throws(() => createSharedModule({ name, rootDir: root }), /rename failed/),
    );
  } finally {
    stderr.mock.restore();
  }
  const message = String(stderr.mock.calls.at(-1)?.arguments[0]);
  const saved = /Its original is in (\S+)\.\n$/.exec(message)?.[1];
  assert.equal(saved, `${first}.gx-original`, message);
  assert.equal(readFileSync(saved, 'utf8'), before[0]);
  assert.deepEqual(snapshot(root).slice(1), before.slice(1));
});

test('keeps an uncommitted edit when the file size limit stops every write', () => {
  const root = fixture();
  const pack = path.join(root, 'ghost/scripts/pack.mts');
  // An edit git does not have.
  writeFileSync(pack, `${read(root, 'ghost/scripts/pack.mts')}// a local note\n`);
  const before = snapshot(root);
  const limit = Math.floor(Buffer.byteLength(before[3]!) / 1024) - 1;
  // The shell command and script are constant; the paths reach them through the environment.
  const result = spawnSync(
    'bash',
    ['-c', 'ulimit -f "$GX_LIMIT" && exec "$GX_NODE" --input-type=module -e "$GX_SCRIPT"'],
    {
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        ...process.env,
        GX_LIMIT: String(limit),
        GX_NODE: process.execPath,
        GX_GENERATOR: fileURLToPath(new URL('../create-shared-module.ts', import.meta.url)),
        GX_NAME: name,
        GX_ROOT: root,
        GX_SCRIPT: `const { createSharedModule } = await import(process.env.GX_GENERATOR);
createSharedModule({ name: process.env.GX_NAME, rootDir: process.env.GX_ROOT });`,
      },
    },
  );
  assert.notEqual(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /EFBIG|file too large/i);
  assert.deepEqual(snapshot(root), before);
  assert.deepEqual(leftovers(root), []);
  assert.equal(existsSync(path.join(root, `ghost/shared/${name}`)), false);
});
