import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { checkContracts } from '../ci/check-contracts.ts';

// Fixtures are package.json documents broken in arbitrary places on purpose.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Manifest = Record<string, any>;

const temporaryDirectories: string[] = [];
after(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function write(filePath: string, content: string) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content);
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const entry = (stem: string) => ({
  source: `./src/${stem}.ts`,
  types: `./build/${stem}.d.ts`,
  default: `./build/${stem}.js`,
});

const FIXTURE_EXPORT = { source: './test/fixtures/fields.ts', types: './test/fixtures/fields.ts' };

// The `#phone-lib` shape: a runtime picked with browser and node conditions.
const BROWSER_NODE_IMPORT = {
  source: { browser: './src/lib.ts', node: './src/lib.node.ts', default: './src/lib.ts' },
  browser: './build/lib.js',
  node: './build/lib.node.js',
  default: './build/lib.js',
};

/** A private contract that follows every rule, using both named exceptions. */
function privateManifest(slug: string): Manifest {
  return structuredClone({
    name: `@tryghost/${slug}`,
    version: 'private',
    private: true,
    license: 'MIT',
    author: 'Ghost Foundation',
    repository: {
      type: 'git',
      url: 'git+https://github.com/TryGhost/Ghost.git',
      directory: `contracts/${slug}`,
    },
    files: ['build'],
    type: 'module',
    main: 'build/index.js',
    types: 'build/index.d.ts',
    imports: { '#lib': BROWSER_NODE_IMPORT },
    exports: {
      '.': entry('index'),
      './structure': entry('structure'),
      './test/fixtures': FIXTURE_EXPORT,
    },
    scripts: {
      build: 'tsc',
      'test:unit': 'NODE_ENV=testing vitest run --coverage',
      test: "pnpm run '/^test:/'",
      'test:types': 'tsc --noEmit -p test/tsconfig.json',
      'lint:code': 'eslint src/ --cache',
      'lint:test': 'eslint test/ --cache',
      lint: "pnpm run '/^lint:/'",
    },
    dependencies: { '@tryghost/valid-public': 'workspace:*', zod: 'catalog:' },
    devDependencies: {
      '@internal/cfg-eslint': 'workspace:*',
      '@internal/cfg-typescript': 'workspace:*',
      '@internal/cfg-vitest': 'workspace:*',
      '@types/node': 'catalog:',
      '@typescript/native': 'catalog:',
      '@vitest/coverage-v8': 'catalog:',
      eslint: 'catalog:',
      typescript: 'catalog:',
      vitest: 'catalog:',
    },
    nx: { targets: { build: { outputs: ['{projectRoot}/build'] } } },
  });
}

/** A public contract that follows every rule, as metafield-types does. */
function publicManifest(slug: string): Manifest {
  const manifest = privateManifest(slug);
  delete manifest.private;
  // A named catalog is as good as the default one.
  manifest.dependencies = { 'libphonenumber-js': 'catalog:phone' };
  manifest.version = '0.1.0';
  manifest.publishConfig = {
    exports: { '.': entry('index'), './structure': entry('structure') },
  };
  return manifest;
}

const CONFIG_FILES: Record<string, string> = {
  'tsconfig.json': json({
    extends: '@internal/cfg-typescript/esm.json',
    compilerOptions: { rootDir: 'src', outDir: 'build' },
    include: ['src/**/*'],
  }),
  'test/tsconfig.json': json({
    extends: '../tsconfig.json',
    compilerOptions: { rootDir: '..', noEmit: true },
    include: ['../src/**/*', '**/*'],
  }),
  'eslint.config.mjs':
    "import { nodeLibConfig } from '@internal/cfg-eslint';\n\nexport default nodeLibConfig({ extraBlocks: [] });\n",
  'vitest.config.ts':
    "import { createVitestConfig } from '@internal/cfg-vitest';\n\nexport default createVitestConfig();\n",
  'src/index.ts': 'export const value = true;\n',
  'src/structure.ts': 'export const structure = true;\n',
  'src/lib.ts': 'export const runtime = "browser";\n',
  'src/lib.node.ts': 'export const runtime = "node";\n',
  'test/fixtures/fields.ts': 'export const fields = [];\n',
};

interface Contract {
  manifest: Manifest;
  /** Files to add or replace; null removes one of the standard files. */
  files?: Record<string, string | null>;
}

async function writeContract(root: string, directory: string, contract: Contract) {
  const files = { ...CONFIG_FILES, ...contract.files, 'package.json': json(contract.manifest) };
  for (const [file, content] of Object.entries(files)) {
    if (content !== null) {
      await write(path.join(root, directory, file), content);
    }
  }
}

async function createRepository(
  contracts: Record<string, Contract>,
  { ignore = [] as string[], template = undefined as Contract | undefined } = {},
) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ghost-contracts-'));
  temporaryDirectories.push(root);
  await write(
    path.join(root, 'package.json'),
    json({ name: 'test-workspace', version: 'private', private: true }),
  );
  await write(
    path.join(root, 'pnpm-workspace.yaml'),
    [
      'packages:',
      "  - 'contracts/*'",
      "  - '!contracts/_template'",
      "  - 'tools/configs/*'",
      ...(ignore.length > 0
        ? ['versioning:', '  ignore:', ...ignore.map((name) => `    - '${name}'`)]
        : []),
      '',
    ].join('\n'),
  );

  // The shared configuration contracts depend on through workspace:*.
  for (const config of ['eslint', 'typescript', 'vitest']) {
    await write(
      path.join(root, 'tools/configs', config, 'package.json'),
      json({ name: `@internal/cfg-${config}`, version: 'private', private: true }),
    );
  }

  const templateManifest = privateManifest('template');
  templateManifest.name = '@tryghost/{{NAME}}';
  templateManifest.description = '{{DESCRIPTION}}';
  templateManifest.repository.directory = '{{DIRECTORY}}';
  delete templateManifest.dependencies;
  await writeContract(root, 'contracts/_template', template ?? { manifest: templateManifest });

  for (const [slug, contract] of Object.entries(contracts)) {
    await writeContract(root, `contracts/${slug}`, contract);
  }
  return root;
}

function errorsFor(errors: string[], directory: string) {
  return errors.filter((error) => error.startsWith(`${directory}/package.json: `));
}

function modified(base: (slug: string) => Manifest, change: (manifest: Manifest) => void) {
  return (slug: string) => {
    const manifest = base(slug);
    change(manifest);
    return manifest;
  };
}

// Each case breaks one rule of a contract that otherwise follows them all; the
// valid private and public contracts are the passing side of every rule.
const FAILING_CASES: Record<
  string,
  { manifest: (slug: string) => Manifest; files?: Contract['files']; errors: string[] }
> = {
  // All contracts
  'bad-name': {
    manifest: modified(privateManifest, (m) => (m.name = '@tryghost/Bad_Name')),
    errors: ['name must use the @tryghost/<kebab-case-name> form'],
  },
  'unscoped-name': {
    manifest: modified(privateManifest, (m) => (m.name = 'unscoped-name')),
    errors: ['name must use the @tryghost/<kebab-case-name> form'],
  },
  commonjs: {
    manifest: modified(privateManifest, (m) => (m.type = 'commonjs')),
    errors: ['type must be "module"'],
  },
  'files-src': {
    manifest: modified(privateManifest, (m) => (m.files = ['build', 'src'])),
    errors: ['files must be ["build"]'],
  },
  'condition-order': {
    manifest: modified(privateManifest, (m) => {
      const { source, types, default: target } = entry('structure');
      m.exports['./structure'] = { types, source, default: target };
    }),
    errors: [
      'exports../structure conditions must be source, types, default in that order (only a test-fixture export under ./test/fixtures may have just source and types)',
    ],
  },
  'require-condition': {
    manifest: modified(privateManifest, (m) => {
      m.exports['./structure'] = { ...entry('structure'), require: './build/structure.cjs' };
    }),
    errors: [
      'exports../structure conditions must be source, types, default in that order (only a test-fixture export under ./test/fixtures may have just source and types)',
    ],
  },
  'types-outside-build': {
    manifest: modified(
      privateManifest,
      (m) => (m.exports['./structure'].types = './src/structure.ts'),
    ),
    errors: ['exports../structure.types must be "./build/structure.d.ts"'],
  },
  'default-other-file': {
    manifest: modified(
      privateManifest,
      (m) => (m.exports['./structure'].default = './build/index.js'),
    ),
    errors: ['exports../structure.default must be "./build/structure.js"'],
  },
  'source-outside-src': {
    manifest: modified(
      privateManifest,
      (m) => (m.exports['./structure'].source = './lib/structure.ts'),
    ),
    errors: ['exports../structure.source must point to ./src/<path>.ts'],
  },
  'source-missing': {
    manifest: modified(privateManifest, (m) => (m.exports['./extra'] = entry('extra'))),
    errors: ['exports../extra.source does not exist (./src/extra.ts)'],
  },
  'fixture-pattern': {
    manifest: modified(privateManifest, (m) => (m.exports['./test/fixtures/*'] = FIXTURE_EXPORT)),
    errors: ['exports../test/fixtures/* must name one entry point, not a pattern'],
  },
  'export-pattern': {
    manifest: modified(privateManifest, (m) => (m.exports['./*'] = entry('structure'))),
    errors: ['exports../* must name one entry point, not a pattern'],
  },
  'export-key-without-dot': {
    manifest: modified(privateManifest, (m) => (m.exports.extra = entry('structure'))),
    errors: ['exports.extra must be "." or a subpath starting with "./"'],
  },
  'no-root-export': {
    manifest: modified(privateManifest, (m) => delete m.exports['.']),
    errors: ['exports must define the "." entry point'],
  },
  'main-mismatch': {
    manifest: modified(privateManifest, (m) => (m.main = 'build/structure.js')),
    errors: ['main must be "build/index.js"'],
  },
  'javascript-source': {
    manifest: privateManifest,
    files: { 'src/nested/legacy.js': 'export {};\n' },
    errors: ['src/ must be TypeScript only (src/nested/legacy.js)'],
  },
  'javascript-test': {
    manifest: privateManifest,
    files: { 'test/helper.cjs': 'module.exports = {};\n' },
    errors: ['test/ must be TypeScript only (test/helper.cjs)'],
  },
  'own-tsconfig': {
    manifest: privateManifest,
    files: {
      'tsconfig.json': json({
        extends: '../../tsconfig.json',
        compilerOptions: { rootDir: 'src', outDir: 'build' },
        include: ['src/**/*'],
      }),
    },
    errors: [
      'tsconfig.json (extends, compilerOptions.rootDir, compilerOptions.outDir, include) must be {"extends":"@internal/cfg-typescript/esm.json","rootDir":"src","outDir":"build","include":["src/**/*"]}',
    ],
  },
  'tsconfig-no-emit': {
    manifest: privateManifest,
    files: {
      'tsconfig.json': json({
        extends: '@internal/cfg-typescript/esm.json',
        compilerOptions: { rootDir: 'src', outDir: 'build', noEmit: true },
        include: ['src/**/*'],
      }),
    },
    errors: ['tsconfig.json must not set compilerOptions.noEmit'],
  },
  'test-tsconfig-null': {
    manifest: privateManifest,
    files: { 'test/tsconfig.json': 'null\n' },
    errors: [
      "invalid test/tsconfig.json (The root value of a 'tsconfig.json' file must be an object.)",
    ],
  },
  'tsconfig-malformed': {
    manifest: privateManifest,
    files: { 'tsconfig.json': '{ "extends": }\n' },
    errors: ['invalid tsconfig.json (Expression expected.)'],
  },
  'test-tsconfig-emits': {
    manifest: privateManifest,
    files: {
      'test/tsconfig.json': json({
        extends: '../tsconfig.json',
        compilerOptions: { rootDir: '..' },
        include: ['../src/**/*', '**/*'],
      }),
    },
    errors: [
      'test/tsconfig.json (extends, compilerOptions.rootDir, compilerOptions.noEmit, include) must be {"extends":"../tsconfig.json","rootDir":"..","noEmit":true,"include":["../src/**/*","**/*"]}',
    ],
  },
  'own-eslint-config': {
    manifest: privateManifest,
    files: { 'eslint.config.mjs': 'export default [];\n' },
    errors: ['eslint.config.mjs must export nodeLibConfig(…) from @internal/cfg-eslint'],
  },
  'missing-vitest-config': {
    manifest: privateManifest,
    files: { 'vitest.config.ts': null },
    errors: ['missing vitest.config.ts'],
  },
  'own-build-script': {
    manifest: modified(privateManifest, (m) => (m.scripts.build = 'tsup')),
    errors: ['scripts.build must be "tsc"'],
  },
  'missing-cfg-vitest': {
    manifest: modified(privateManifest, (m) => delete m.devDependencies['@internal/cfg-vitest']),
    errors: ['devDependencies.@internal/cfg-vitest must be "workspace:*"'],
  },
  'nx-outputs': {
    manifest: modified(
      privateManifest,
      (m) => (m.nx.targets.build.outputs = ['{projectRoot}/dist']),
    ),
    errors: ['nx.targets.build.outputs must be ["{projectRoot}/build"]'],
  },
  'external-range': {
    manifest: modified(privateManifest, (m) => (m.dependencies.zod = '^3.0.0')),
    errors: ['dependencies.zod must use catalog: (an external dependency)'],
  },
  'external-peer-range': {
    manifest: modified(privateManifest, (m) => (m.peerDependencies = { zod: '>=3' })),
    errors: ['peerDependencies.zod must use catalog: (an external dependency)'],
  },
  'workspace-range': {
    manifest: modified(
      privateManifest,
      (m) => (m.dependencies['@tryghost/valid-public'] = '^0.1.0'),
    ),
    errors: ['dependencies.@tryghost/valid-public must use workspace:*'],
  },

  // The test-fixture export exception
  'fixture-with-default': {
    manifest: modified(privateManifest, (m) => {
      m.exports['./test/fixtures'] = { ...FIXTURE_EXPORT, default: './test/fixtures/fields.ts' };
    }),
    errors: ['exports../test/fixtures.source must point to ./src/<path>.ts'],
  },
  'fixture-outside-test': {
    manifest: modified(privateManifest, (m) => {
      m.exports['./test/fixtures'] = { source: './src/structure.ts', types: './src/structure.ts' };
    }),
    errors: [
      'exports../test/fixtures conditions must be source, types, default in that order (only a test-fixture export under ./test/fixtures may have just source and types)',
    ],
  },
  'source-types-only': {
    manifest: modified(privateManifest, (m) => {
      m.exports['./structure'] = { source: './src/structure.ts', types: './build/structure.d.ts' };
    }),
    errors: [
      'exports../structure conditions must be source, types, default in that order (only a test-fixture export under ./test/fixtures may have just source and types)',
    ],
  },
  'fixture-missing': {
    manifest: privateManifest,
    files: { 'test/fixtures/fields.ts': null },
    errors: ['exports../test/fixtures.source does not exist'],
  },

  // The browser/node import exception
  'import-extra-condition': {
    manifest: modified(privateManifest, (m) => (m.imports['#lib'].deno = './build/lib.js')),
    errors: [
      'imports.#lib must have source, browser, node, default conditions, with source holding browser, node, default',
    ],
  },
  'import-plain-alias': {
    manifest: modified(privateManifest, (m) => (m.imports['#lib'] = './src/lib.ts')),
    errors: [
      'imports.#lib must have source, browser, node, default conditions, with source holding browser, node, default',
    ],
  },
  'import-wrong-build': {
    manifest: modified(privateManifest, (m) => (m.imports['#lib'].node = './build/lib.js')),
    errors: ['imports.#lib.node must be "./build/lib.node.js"'],
  },
  'import-missing-source': {
    manifest: privateManifest,
    files: { 'src/lib.node.ts': null },
    errors: ['imports.#lib.source.node does not exist (./src/lib.node.ts)'],
  },

  // Private contracts
  'private-semver': {
    manifest: modified(privateManifest, (m) => (m.version = '1.0.0')),
    errors: [
      'version must be "private"',
      'lint:versioning: private, so its version must be "private" (found "1.0.0")',
    ],
  },

  // Public contracts
  'private-flag-missing': {
    manifest: modified(privateManifest, (m) => delete m.private),
    errors: [
      'public, so version must be canonical semver, such as 0.1.0 (found "private")',
      'public, so publishConfig.exports must mirror exports, in the same order, without test-fixture exports',
      'lint:versioning: published, but its version "private" is not semver',
    ],
  },
  'public-loose-version': {
    manifest: modified(publicManifest, (m) => (m.version = 'v0.1.0')),
    errors: ['public, so version must be canonical semver, such as 0.1.0 (found "v0.1.0")'],
  },
  'public-missing-publish-exports': {
    manifest: modified(publicManifest, (m) => delete m.publishConfig.exports['./structure']),
    errors: [
      'public, so publishConfig.exports must mirror exports, in the same order, without test-fixture exports',
    ],
  },
  'public-reorders-conditions': {
    manifest: modified(publicManifest, (m) => {
      const { source, types, default: target } = entry('index');
      m.publishConfig.exports['.'] = { default: target, source, types };
    }),
    errors: [
      'public, so publishConfig.exports must mirror exports, in the same order, without test-fixture exports',
    ],
  },
  'public-publishes-fixtures': {
    manifest: modified(
      publicManifest,
      (m) => (m.publishConfig.exports['./test/fixtures'] = FIXTURE_EXPORT),
    ),
    errors: [
      'public, so publishConfig.exports must mirror exports, in the same order, without test-fixture exports',
    ],
  },
  'public-repository': {
    manifest: modified(
      publicManifest,
      (m) => (m.repository.directory = 'packages/public-repository'),
    ),
    errors: ['repository.directory must be "contracts/public-repository"'],
  },
  'public-ignored': {
    manifest: publicManifest,
    errors: [
      'public, but not published by the changeset lane (publish-packages.yml): it is private or listed in versioning.ignore',
      'lint:versioning: published, but listed in versioning.ignore',
    ],
  },
};

describe('pnpm lint:contracts', () => {
  let errors: string[];

  before(async () => {
    const contracts: Record<string, Contract> = {
      'valid-private': {
        manifest: privateManifest('valid-private'),
        // TypeScript accepts comments and trailing commas in its configs.
        files: {
          'tsconfig.json': `{
  // The shared ESM configuration.
  "extends": "@internal/cfg-typescript/esm.json",
  "compilerOptions": { "rootDir": "src", "outDir": "build", },
  "include": ["src/**/*"],
}
`,
          'test/tsconfig.json': `{
  "extends": "../tsconfig.json", // the build config
  "compilerOptions": { "rootDir": "..", "noEmit": true },
  "include": ["../src/**/*", "**/*"],
}
`,
        },
      },
      'valid-public': { manifest: publicManifest('valid-public') },
    };
    for (const [slug, failing] of Object.entries(FAILING_CASES)) {
      contracts[slug] = { manifest: failing.manifest(slug), files: failing.files };
    }
    errors = await checkContracts(
      await createRepository(contracts, { ignore: ['@tryghost/public-ignored'] }),
    );
  });

  it('passes a private and a public contract that use both named exceptions, and the template', () => {
    assert.deepEqual(errorsFor(errors, 'contracts/valid-private'), []);
    assert.deepEqual(errorsFor(errors, 'contracts/valid-public'), []);
    assert.deepEqual(errorsFor(errors, 'contracts/_template'), []);
  });

  for (const [slug, failing] of Object.entries(FAILING_CASES)) {
    it(`fails ${slug}`, () => {
      const directory = `contracts/${slug}`;
      assert.deepEqual(
        errorsFor(errors, directory),
        failing.errors.map((error) => `${directory}/package.json: ${error}`),
      );
    });
  }

  it('reports nothing beyond the failing cases', () => {
    const expected = Object.values(FAILING_CASES).reduce(
      (total, failing) => total + failing.errors.length,
      0,
    );
    assert.equal(errors.length, expected, errors.join('\n'));
  });
});

describe('the contract template', () => {
  it('fails when what it generates breaks a rule', async () => {
    const template = privateManifest('template');
    template.name = '@tryghost/{{NAME}}';
    template.repository.directory = '{{DIRECTORY}}';
    delete template.dependencies;
    template.version = '0.0.0';
    const root = await createRepository({}, { template: { manifest: template } });
    assert.deepEqual(await checkContracts(root), [
      'contracts/_template/package.json: version must be "private"',
    ]);
  });

  it('fails when it is unreadable', async () => {
    const root = await createRepository({});
    await rm(path.join(root, 'contracts/_template/package.json'));
    const errors = await checkContracts(root);
    assert.equal(errors.length, 1);
    assert.match(
      errors[0] ?? '',
      /^contracts\/_template\/package\.json: unreadable or invalid JSON/,
    );
  });
});
