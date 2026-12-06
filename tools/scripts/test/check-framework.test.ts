import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { it, type TestContext } from 'node:test';
import { checkFrameworkPackages } from '../ci/check-framework.ts';
import { ROOT_DIR } from '../lib/constants.ts';

function workspace(t: TestContext, files: Record<string, string | object>) {
  const root = mkdtempSync(path.join(tmpdir(), 'ghost-framework-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, contents] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(
      path.join(root, file),
      typeof contents === 'string' ? contents : JSON.stringify(contents, null, 2),
    );
  }
  return root;
}

const category = (name: string) => ({
  source: `./src/${name}/index.ts`,
  types: `./build/${name}/index.d.ts`,
  default: `./build/${name}/index.js`,
});

const supportManifest = () => ({
  name: '@tryghost/support',
  version: 'private',
  private: true,
  files: ['build'],
  type: 'module',
  exports: { './async': category('async') } as Record<string, unknown>,
  scripts: {
    build: 'tsc',
    'test:unit': 'NODE_ENV=testing vitest run --coverage',
    test: "pnpm run '/^test:/'",
    'test:types': 'tsc --noEmit -p test/tsconfig.json',
    'lint:code': 'eslint src/ --cache',
    'lint:test': 'eslint test/ --cache',
    lint: "pnpm run '/^lint:/'",
  } as Record<string, string>,
  dependencies: { '@tryghost/errors': 'catalog:' } as Record<string, string>,
  devDependencies: { '@internal/cfg-eslint': 'workspace:*' },
  nx: { targets: { build: { outputs: ['{projectRoot}/build'] } } },
});

const frameworkEslintConfig =
  "import { frameworkConfig } from '@internal/cfg-eslint';\n\nexport default frameworkConfig();\n";

// A pnpm workspace with one local package, so the check can tell a workspace
// dependency from an external one.
const workspaceFiles = {
  'pnpm-workspace.yaml': "packages:\n  - 'framework/*'\n  - 'tools/configs/*'\n",
  'tools/configs/eslint/package.json': { name: '@internal/cfg-eslint', private: true },
};

it('accepts a framework package that follows framework/README.md', async (t) => {
  const root = workspace(t, {
    ...workspaceFiles,
    'ghost/package.json': { name: 'ghost', imports: { '#support/*': '@tryghost/support/*' } },
    'framework/support/package.json': supportManifest(),
    'framework/support/eslint.config.mjs': frameworkEslintConfig,
    'framework/support/src/async/index.ts': 'export const pool = 1;',
    'framework/README.md': '# Framework',
  });
  assert.deepEqual(await checkFrameworkPackages(root), []);
});

it('rejects each departure from the framework package rules', async (t) => {
  const manifest: Record<string, unknown> & ReturnType<typeof supportManifest> = {
    ...supportManifest(),
    name: '@tryghost/framework-support',
    version: '1.0.0',
    private: false,
    files: ['build', 'src'],
    type: 'commonjs',
    main: './build/index.js',
    types: './build/index.d.ts',
    ghostPackage: './build/index.js',
    nx: { targets: { build: { outputs: [] } } },
  };
  manifest.exports = {
    '.': category('index'),
    './*': category('*'),
    './async': {
      types: './build/async/index.d.ts',
      source: './src/async/index.ts',
      default: './build/async/index.js',
    },
    './missing': category('missing'),
  };
  // Every required script departs, and lint is missing.
  manifest.scripts = {
    build: 'tsc -b',
    'test:unit': 'vitest run',
    test: 'vitest',
    'test:types': 'tsc --noEmit',
    'lint:code': 'eslint src/',
    'lint:test': 'eslint test/',
  };
  // A range or catalog: for a workspace package, and a range or workspace:*
  // for an external one, in each dependency section.
  manifest.dependencies = { '@tryghost/errors': '^1.0.0', '@internal/cfg-eslint': 'workspace:^' };
  manifest.devDependencies = { '@internal/cfg-eslint': 'catalog:' };
  manifest.peerDependencies = { '@tryghost/errors': 'workspace:*' };
  manifest.optionalDependencies = { '@internal/cfg-eslint': '^1.0.0' };
  const root = workspace(t, {
    ...workspaceFiles,
    'ghost/package.json': {
      name: 'ghost',
      imports: { '#support/*': './framework/support/*', '#other/*': '@tryghost/support/*' },
    },
    'framework/support/package.json': manifest,
    'framework/support/eslint.config.mjs':
      "import { nodeLibConfig } from '@internal/cfg-eslint';\n\nexport default nodeLibConfig();\n",
    'framework/support/src/async/index.ts': 'export const pool = 1;',
  });
  const at = 'framework/support/package.json';
  assert.deepEqual(
    (await checkFrameworkPackages(root)).sort(),
    [
      `${at}: name must be "@tryghost/support"`,
      `${at}: version must be "private"`,
      `${at}: private must be true`,
      `${at}: files must be ["build"]`,
      `${at}: type must be "module"`,
      `${at}: remove main; framework packages have no root export`,
      `${at}: remove types; framework packages have no root export`,
      `${at}: remove ghostPackage; framework packages have no root export`,
      `${at}: exports["."] is not a category. Export each category as "./<category>", with no root (".") or wildcard export.`,
      `${at}: exports["./*"] is not a category. Export each category as "./<category>", with no root (".") or wildcard export.`,
      `${at}: exports["./async"] must be ${JSON.stringify(category('async'))}`,
      `${at}: exports["./missing"] has no src/missing/index.ts`,
      `${at}: scripts.build must be "tsc"`,
      `${at}: scripts.test:unit must be "NODE_ENV=testing vitest run --coverage"`,
      `${at}: scripts.test:types must be "tsc --noEmit -p test/tsconfig.json"`,
      `${at}: scripts.test must be "pnpm run '/^test:/'"`,
      `${at}: scripts.lint:code must be "eslint src/ --cache"`,
      `${at}: scripts.lint:test must be "eslint test/ --cache"`,
      `${at}: scripts.lint must be "pnpm run '/^lint:/'"`,
      `${at}: nx.targets.build.outputs must be ["{projectRoot}/build"]`,
      `${at}: dependencies.@tryghost/errors is an external package; use catalog:`,
      `${at}: dependencies.@internal/cfg-eslint is a workspace package; use workspace:*`,
      `${at}: devDependencies.@internal/cfg-eslint is a workspace package; use workspace:*`,
      `${at}: peerDependencies.@tryghost/errors is an external package; use catalog:`,
      `${at}: optionalDependencies.@internal/cfg-eslint is a workspace package; use workspace:*`,
      'framework/support/eslint.config.mjs: must be `export default frameworkConfig();` from @internal/cfg-eslint',
      'ghost/package.json: imports must map "#support/*" to "@tryghost/support/*", the only way Ghost imports framework/support',
      'ghost/package.json: imports["#other/*"] reaches framework/support. Ghost imports it only through "#support/*".',
    ].sort(),
  );
});

it('passes the real Support and Foundation packages', async () => {
  assert.deepEqual(await checkFrameworkPackages(ROOT_DIR), []);
});

// Lints with each real package's own eslint.config.mjs, so the test covers the
// config Support and Foundation use. Each run is its own ESLint process, as in
// the packages' lint scripts: typescript-eslint keeps one tsconfig root per process.
const eslintManifest = findPackageJSON('eslint', import.meta.url) ?? assert.fail('no eslint');
const eslintBin = path.join(
  path.dirname(eslintManifest),
  (JSON.parse(readFileSync(eslintManifest, 'utf8')) as { bin: { eslint: string } }).bin.eslint,
);
for (const name of ['support', 'foundation']) {
  it(`bans default exports in ${name} source, and only there`, () => {
    const cwd = path.join(ROOT_DIR, 'framework', name);
    const messages = (code: string, file: string) => {
      const result = spawnSync(
        process.execPath,
        [eslintBin, '--format', 'json', '--stdin', '--stdin-filename', file],
        { cwd, input: code, encoding: 'utf8' },
      );
      const [report] = JSON.parse(result.stdout) as {
        messages: { ruleId: string | null; line: number }[];
      }[];
      return report!.messages.map(({ ruleId, line }) => [ruleId, line]);
    };
    assert.deepEqual(
      messages(
        'export const pool = 1;\nexport function run() {}\nexport type Pool = number;\n',
        'src/example/index.ts',
      ),
      [],
    );
    assert.deepEqual(
      messages(
        "export default function run() {}\nconst pool = 1;\nexport { pool as default };\nexport { default } from './other.ts';\nexport * as other from './other.ts';\n",
        'src/example/index.ts',
      ),
      [
        ['no-restricted-exports', 1],
        ['no-restricted-exports', 3],
        ['no-restricted-exports', 4],
      ],
    );
    // Tests are not framework exports.
    assert.deepEqual(messages('export default {};\n', 'test/example/index.test.ts'), []);
  });
}

// Runs the Nx check in its own process: Nx reads its workspace root once, when it loads.
function checkBuilds(root: string, exemptions: Record<string, string>) {
  const script = path.join(ROOT_DIR, 'tools/scripts/ci/check-framework.ts');
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { checkFrameworkBuilds } from ${JSON.stringify(script)};
       console.log(JSON.stringify(await checkFrameworkBuilds(${JSON.stringify(root)}, ${JSON.stringify(exemptions)})));`,
    ],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  return (JSON.parse(result.stdout.trim().split('\n').at(-1)!) as string[]).sort();
}

function nxWorkspace(t: TestContext, generatorTest: object) {
  const root = workspace(t, {
    'package.json': { name: 'fixture', private: true },
    'pnpm-workspace.yaml': "packages:\n  - 'framework/*'\n  - 'ghost'\n  - 'tools/*'\n",
    'nx.json': {
      namedInputs: { default: ['{projectRoot}/**/*'] },
      targetDefaults: { build: { dependsOn: ['^build'], cache: true } },
    },
    'framework/foundation/package.json': {
      name: '@tryghost/foundation',
      scripts: { build: 'tsc' },
    },
    'framework/foundation/src/logging/index.ts': 'export type Logger = {};',
    'framework/foundation/src/logging/logger.ts': 'export const create = () => ({});',
    'ghost/package.json': {
      name: 'ghost',
      dependencies: { '@tryghost/foundation': 'workspace:*' },
      scripts: { lint: 'eslint .', dev: 'node index.js' },
      nx: { targets: { lint: { cache: true } } },
    },
    // A JSDoc type import is still an import: tsc resolves it in JavaScript.
    'ghost/support/define-service.js':
      "/** @param {import('#foundation/logging').Logger} logger */\nexports.define = (logger) => logger;\n",
    // Reaches Ghost's files only through its dependency on ghost (^default),
    // and its own test holds strings that look like imports but are not: one
    // looks like a JSDoc type, and one sits in an ordinary block comment.
    'tools/consumer/test/fixture.test.js':
      'exports.source = "import \'#foundation/logging\';";\n' +
      'exports.jsdoc = "/** @type {import(\'#foundation/logging\').Logger} */";\n' +
      "/* import('#support/async') */\n",
    'tools/consumer/package.json': {
      name: '@internal/consumer',
      dependencies: { ghost: 'workspace:*' },
      scripts: { test: 'node --test' },
      nx: { targets: { test: { cache: true } } },
    },
    // Copies and type-checks ghost/support/define-service.js, like gx's service generator test.
    'tools/gx/package.json': {
      name: '@internal/gx',
      scripts: { 'test:unit': 'node --test' },
      nx: {
        targets: {
          'test:unit': {
            cache: true,
            inputs: ['default', '{workspaceRoot}/ghost/support/define-service.js'],
            ...generatorTest,
          },
        },
      },
    },
  });
  mkdirSync(path.join(root, 'node_modules'));
  symlinkSync(
    path.join(ROOT_DIR, 'tools/scripts/node_modules/nx'),
    path.join(root, 'node_modules/nx'),
  );
  return root;
}

it('requires a cached target that reads an import of a framework package to build it and hash its source', (t) => {
  const lint = { 'ghost:lint': 'ESLint resolves no imports.' };
  const failing = nxWorkspace(t, {});
  const task = '@internal/gx:test:unit';
  const reads = 'reads ghost/support/define-service.js, which imports @tryghost/foundation';
  assert.deepEqual(checkBuilds(failing, lint), [
    `${task} ${reads}, but does not build it first. Add { "projects": ["@tryghost/foundation"], "target": "build" } to its dependsOn.`,
    `${task} ${reads}, but does not hash its source. Add "{workspaceRoot}/framework/foundation/src/**/*" to its inputs.`,
  ]);
  // Without its reviewed entry, Ghost's own lint target is held to the same rule.
  assert.ok(checkBuilds(failing, {}).some((error) => error.startsWith('ghost:lint reads ')));

  const passing = nxWorkspace(t, {
    dependsOn: [{ projects: ['@tryghost/foundation'], target: 'build' }],
    inputs: [
      'default',
      '{workspaceRoot}/ghost/support/define-service.js',
      '{workspaceRoot}/framework/foundation/src/**/*',
    ],
  });
  assert.deepEqual(checkBuilds(passing, lint), []);
  // Hashing part of the source is not enough: a change to another file would reuse a stale build.
  const partial = nxWorkspace(t, {
    dependsOn: [{ projects: ['@tryghost/foundation'], target: 'build' }],
    inputs: [
      'default',
      '{workspaceRoot}/ghost/support/define-service.js',
      '{workspaceRoot}/framework/foundation/src/logging/index.ts',
    ],
  });
  assert.deepEqual(checkBuilds(partial, lint), [
    `${task} ${reads}, but does not hash its source. Add "{workspaceRoot}/framework/foundation/src/**/*" to its inputs.`,
  ]);
  // A reviewed entry that no longer applies must be removed.
  assert.deepEqual(checkBuilds(passing, { ...lint, 'ghost:dev': 'Uncached.' }), [
    'ghost:dev is listed in sourceOnlyTargets but reads no file that imports a framework package. Remove it.',
  ]);
});
