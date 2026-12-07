import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const requireRoot = createRequire(path.join(root, 'package.json'));
const binary = path.join(path.dirname(requireRoot.resolve('oxlint/package.json')), 'bin/oxlint');
const config = JSON.parse(readFileSync(path.join(root, '.oxlintrc.json'), 'utf8'));
const ruleName = 'ghost/shared-module-shape';
const entry = 'ghost/shared/limits/index.ts';
const prefix = `import { defineModule } from '#support/module';\n`;
const module = `export const limits = defineModule('Limits', { create: (deps: Deps) => new LimitService(deps) });`;

interface Diagnostic {
  code: string;
  message: string;
  severity: string;
  labels: { span: { line: number; column: number } }[];
}

// Writes code to filename and any other files given, and lints filename only.
function lint(code: string, filename = entry, others: Record<string, string> = {}) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'ghost-shared-module-oxlint-'));
  try {
    const localConfig = structuredClone(config);
    cpSync(path.join(root, 'tools/configs/oxlint'), path.join(cwd, 'tools/configs/oxlint'), {
      recursive: true,
    });
    // Other rules in the plugin load the shared service policy from the repository root.
    for (const file of [
      '.dependency-cruiser.cjs',
      'tools/scripts/ci/service-dependency-resolver.mjs',
    ]) {
      mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
      cpSync(path.join(root, file), path.join(cwd, file));
    }
    // That policy scans Ghost Core's source when the plugin loads.
    mkdirSync(path.join(cwd, 'ghost/core'), { recursive: true });
    for (const plugin of localConfig.jsPlugins) {
      plugin.specifier = `./tools/configs/oxlint/${path.basename(plugin.specifier)}`;
    }
    writeFileSync(path.join(cwd, '.oxlintrc.json'), JSON.stringify(localConfig));
    for (const [file, source] of Object.entries({ ...others, [filename]: code })) {
      mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
      writeFileSync(path.join(cwd, file), source);
    }
    const result = spawnSync(
      process.execPath,
      [binary, '--deny-warnings', '--format', 'json', filename],
      {
        cwd,
        env: { ...process.env, FORCE_COLOR: undefined, NO_COLOR: '1' },
        encoding: 'utf8',
        timeout: 30_000,
      },
    );
    assert.ifError(result.error);
    assert.equal(result.stderr, '');
    assert.ok(result.status === 0 || result.status === 1, result.stdout);
    const output = JSON.parse(result.stdout) as { diagnostics: Diagnostic[] };
    return { ...output, status: result.status };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

const messages = {
  missing: /export const <name> = defineModule/,
  runtimeExport: /exports only its defineModule result/,
};

const valid = [
  ['one defineModule export', prefix + module],
  [
    'an aliased helper import',
    `import { defineModule as define } from '#support/module'; export const limits = define('Limits', { create });`,
  ],
  [
    'type exports in every form',
    prefix +
      `import type { LimitService } from './limits';
      export type { Limits } from './limits'; export { type LimitsDependencies } from './limits';
      export type * from './types'; export interface Options { host: string } export type Id = string;
      export type { LimitService }; export declare const marker: unique symbol;
      ${module}`,
  ],
  [
    'a satisfies check',
    prefix +
      `import type { Module } from '#support/module'; export const limits = defineModule('Limits', { create }) satisfies Module<Deps, Api>;`,
  ],
  [
    'type assertions',
    prefix + `export const limits = defineModule('Limits', { create }) as Module<Deps, Api>;`,
  ],
  [
    'calls on globals named like Object.prototype members',
    prefix +
      `const tag = (value) => toString.call(value) + constructor.name + hasOwnProperty.call(value, 'x'); ${module}`,
  ],
  [
    'local helpers that are not exported',
    prefix +
      `const loadHostLimits = (service, deps) => service.load(deps);
      export const limits = defineModule('Limits', { create, start: loadHostLimits });`,
  ],
  [
    'shadowed CommonJS names',
    prefix +
      `function run(module, exports, Object) { module.exports = {}; module['exports'].other = 1; exports.other = 1; Object.assign(exports, {}); } function other(Reflect, exports) { Reflect.set(exports, 'x', 1); ({ a: exports.a } = {}); } const local = {}; ({ a: local.a } = source); ${module}`,
  ],
] as const;
for (const [name, code] of valid) {
  test(`accepts ${name}`, () => {
    const result = lint(code);
    assert.equal(result.status, 0, JSON.stringify(result.diagnostics));
    assert.deepEqual(result.diagnostics, []);
  });
}

// Each fixture has one problem. When the module export is missing, the rule
// also reports any export that tried to be it.
const rejected: [string, string, (keyof typeof messages)[]][] = [
  ['no export', prefix + `const limits = defineModule('Limits', { create });`, ['missing']],
  ['an empty module', 'export {};', ['missing']],
  [
    'a lookalike helper',
    `import { defineModule } from './define-module'; ${module}`,
    ['missing', 'runtimeExport'],
  ],
  [
    'a type-only helper import',
    `import type { defineModule } from '#support/module'; ${module}`,
    ['missing', 'runtimeExport'],
  ],
  [
    'a let export',
    prefix + `export let limits = defineModule('Limits', { create });`,
    ['missing', 'runtimeExport'],
  ],
  [
    'a separate export list',
    prefix + `const limits = defineModule('Limits', { create }); export { limits };`,
    ['missing', 'runtimeExport'],
  ],
  [
    'a hand-written lifecycle',
    'export const limits = { start() {}, stop() {} };',
    ['missing', 'runtimeExport'],
  ],
  ['a named function', prefix + `export function helper() {} ${module}`, ['runtimeExport']],
  ['a second constant', prefix + `export const other = true; ${module}`, ['runtimeExport']],
  ['a class', prefix + `export class LimitService {} ${module}`, ['runtimeExport']],
  ['an enum', prefix + `export enum Kind { Host } ${module}`, ['runtimeExport']],
  [
    'a second module',
    prefix + `${module} export const other = defineModule('Other', { create });`,
    ['runtimeExport'],
  ],
  [
    'an extra declarator',
    prefix + module.replace(/;$/, ', other = 1;'),
    ['missing', 'runtimeExport'],
  ],
  ['a named re-export', prefix + `export { helper } from './helper'; ${module}`, ['runtimeExport']],
  ['a wildcard re-export', prefix + `export * from './limits'; ${module}`, ['runtimeExport']],
  ['a default export', prefix + `${module} export default limits;`, ['runtimeExport']],
  [
    'an export assignment',
    prefix + `export = defineModule('Limits', { create });`,
    ['missing', 'runtimeExport'],
  ],
  ['a CommonJS named export', prefix + `${module} exports.helper = helper;`, ['runtimeExport']],
  ['a CommonJS replacement', prefix + `${module} module.exports = { limits };`, ['runtimeExport']],
  [
    'a computed CommonJS export',
    prefix + `${module} module['exports'].helper = helper;`,
    ['runtimeExport'],
  ],
  [
    'a wrapper that runs',
    prefix + `export const limits = Object.freeze(defineModule('Limits', { create }));`,
    ['missing', 'runtimeExport'],
  ],
  [
    'Object.defineProperty on exports',
    prefix + `${module} Object.defineProperty(exports, 'helper', { value: helper });`,
    ['runtimeExport'],
  ],
  [
    'Object.assign on module.exports',
    prefix + `${module} Object.assign(module.exports, { helper });`,
    ['runtimeExport'],
  ],
  [
    'Object.defineProperties on computed module exports',
    prefix + `${module} Object.defineProperties(module['exports'], { helper: { value: helper } });`,
    ['runtimeExport'],
  ],
  [
    'Reflect.set on exports',
    prefix + `${module} Reflect.set(exports, 'helper', helper);`,
    ['runtimeExport'],
  ],
  [
    'Reflect.defineProperty on module.exports',
    prefix + `${module} Reflect.defineProperty(module.exports, 'helper', { value: helper });`,
    ['runtimeExport'],
  ],
  [
    'an object destructuring write',
    prefix + `${module} ({ a: exports.a } = source);`,
    ['runtimeExport'],
  ],
  ['an array destructuring write', prefix + `${module} [exports.b] = source;`, ['runtimeExport']],
  [
    'a nested destructuring write with a default',
    prefix + `${module} ({ a: [{ b: module.exports.b = 1 }] } = source);`,
    ['runtimeExport'],
  ],
  [
    'a rest destructuring write',
    prefix + `${module} ({ ...exports.rest } = source); [...module['exports'].list] = source;`,
    ['runtimeExport', 'runtimeExport'],
  ],
  [
    'a CommonJS nested export',
    prefix + `${module} module.exports.helper = helper;`,
    ['runtimeExport'],
  ],
];
for (const [name, code, messageIds] of rejected) {
  test(`rejects ${name}`, () => {
    const result = lint(code);
    assert.equal(result.status, 1, JSON.stringify(result.diagnostics));
    assert.ok(
      result.diagnostics.every(
        (diagnostic) =>
          diagnostic.code === 'ghost(shared-module-shape)' && diagnostic.severity === 'error',
      ),
      JSON.stringify(result.diagnostics),
    );
    assert.deepEqual(
      result.diagnostics
        .map((diagnostic) =>
          Object.keys(messages).find((id) =>
            messages[id as keyof typeof messages].test(diagnostic.message),
          ),
        )
        .sort(),
      [...messageIds].sort(),
    );
  });
}

test('reports the offending export position and supports Oxlint inline exceptions', () => {
  const result = lint(prefix + `${module}\nexport const other = true;`);
  assert.equal(result.diagnostics[0]?.labels[0]?.span.line, 3);
  assert.equal(result.diagnostics[0]?.labels[0]?.span.column, 1);
  assert.equal(
    lint(prefix + `${module}\n// oxlint-disable-next-line ${ruleName}\nexport const other = true;`)
      .status,
    0,
  );
});

test('checks every shared module entry point and nothing else', () => {
  const ordinary = 'export const ordinary = true;';
  assert.equal(lint(ordinary, 'ghost/shared/brand-new/index.ts').status, 1);
  for (const filename of [
    'ghost/shared/limits/limits.ts',
    'ghost/shared/limits/nested/index.ts',
    'ghost/shared/index.ts',
    'ghost/core/server/services/limits.ts',
    'ghost/bootstrap/index.ts',
  ]) {
    // The module has its index.ts, which ghost/shared-module-entry requires.
    assert.equal(lint(ordinary, filename, { [entry]: prefix + module }).status, 0, filename);
  }
});

test('configures the rule for every shared module entry point', () => {
  const overrides = config.overrides.filter(
    (override: { rules: Record<string, unknown> }) => override.rules[ruleName],
  );
  assert.deepEqual(
    overrides.map((override: { files: string[] }) => override.files),
    // Better Auth is a shared module still in Core, until its directory moves to ghost/shared/
    [['ghost/shared/*/index.ts', 'ghost/core/server/auth/better-auth/index.ts']],
  );
  assert.equal(overrides[0].rules[ruleName], 'error');
});

test('requires an index.ts in every shared module folder', () => {
  const file = 'ghost/shared/brand-new/policy.ts';
  const missing = lint('export const policy = true;', file);
  assert.equal(missing.status, 1, JSON.stringify(missing.diagnostics));
  assert.deepEqual(
    missing.diagnostics.map(({ code, message }) => [code, message]),
    [
      [
        'ghost(shared-module-entry)',
        'ghost/shared/brand-new/ has no index.ts. A shared module exports its defineModule module from ghost/shared/brand-new/index.ts.',
      ],
    ],
  );
  const present = lint('export const policy = true;', file, {
    'ghost/shared/brand-new/index.ts': prefix + module,
  });
  assert.equal(present.status, 0, JSON.stringify(present.diagnostics));
  // A directory named index.ts is not an entry file.
  const folder = lint('export const policy = true;', file, {
    'ghost/shared/brand-new/index.ts/helper.ts': 'export {};',
  });
  assert.equal(folder.status, 1, JSON.stringify(folder.diagnostics));
  // Files outside a module folder are not part of a module.
  assert.equal(lint('export {};', 'ghost/shared/helper.ts').status, 0);
});
