import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { legacyInventoryFile } from '../../configs/oxlint/legacy-services.ts';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const requireRoot = createRequire(path.join(root, 'package.json'));
const binary = path.join(path.dirname(requireRoot.resolve('oxlint/package.json')), 'bin/oxlint');
const config = JSON.parse(readFileSync(path.join(root, '.oxlintrc.json'), 'utf8'));
const ruleName = 'ghost/service-root-shape';
const helperImport = '../../../support/define-service';
// Every fixture's create is a local function unless a case says otherwise, as the rule requires.
const prefix = `import { defineService } from '${helperImport}'; const create = () => ({});\n`;
const site = `import type { SiteDependencies } from '../../../site-dependencies'; `;
const factory = `defineService('Example', () => ({}))`;

interface Diagnostic {
  code: string;
  message: string;
  severity: string;
  labels: { span: { line: number; column: number } }[];
}

// The fixture lists one legacy service. Every other root must be standard.
function lint(
  code: string,
  filename = 'ghost/core/server/services/app-installations/index.ts',
  inventory: string | null = JSON.stringify({ services: { legacy: {} } }),
) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'ghost-service-root-oxlint-'));
  try {
    const localConfig = structuredClone(config);
    // A standalone copy must not resolve any ESLint plugin or parser dependencies.
    cpSync(path.join(root, 'tools/configs/oxlint'), path.join(cwd, 'tools/configs/oxlint'), {
      recursive: true,
    });
    // The rules load the shared service policy from the repository root.
    for (const file of [
      '.dependency-cruiser.cjs',
      'tools/scripts/ci/service-dependency-resolver.mjs',
    ]) {
      mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
      cpSync(path.join(root, file), path.join(cwd, file));
    }
    if (inventory !== null) {
      mkdirSync(path.dirname(path.join(cwd, legacyInventoryFile)), { recursive: true });
      writeFileSync(path.join(cwd, legacyInventoryFile), inventory);
    }
    for (const plugin of localConfig.jsPlugins) {
      plugin.specifier = `./tools/configs/oxlint/${path.basename(plugin.specifier)}`;
    }
    writeFileSync(path.join(cwd, '.oxlintrc.json'), JSON.stringify(localConfig));
    mkdirSync(path.dirname(path.join(cwd, filename)), { recursive: true });
    writeFileSync(path.join(cwd, filename), code);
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
    return { ...output, status: result.status, stdout: result.stdout };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

const valid = [
  ['empty module marker', `export {}; export default ${factory};`],
  ['default initializer', `export default ${factory};`],
  [
    'erased type exports',
    `export type { Actor } from './actions'; export { type Result } from './models';
    export interface Context { actor: string } export type Id = string; export default ${factory};`,
  ],
  [
    'explicit extras',
    `const extras = { isAvailable, actingContext }; const root = defineService('Example', create, extras); export default root;`,
  ],
  ['inline extras', `export default defineService('Example', create, { scheduleCheckJob });`],
  [
    'lifecycle hooks',
    `export default defineService('Example', { create: () => new Service(), start: (service) => service.listen(), stop: (service) => service.close() });`,
  ],
  [
    'lifecycle hooks with extras',
    `export default defineService('Example', { create, start, stop }, { scheduleCheckJob });`,
  ],
  ['initializer alias', `const first = ${factory}; const second = first; export default second;`],
  [
    'shadowed root',
    `const root = ${factory}; function run(root) { root.other = 1; } export default root;`,
  ],
  [
    'shadowed CommonJS names',
    `const root = ${factory}; function run(module, exports) { module.exports = {}; exports.other = 1; } export default root;`,
  ],
  [
    'instance operations',
    `const root = ${factory}; function read() { root.service.check(); } export default root;`,
  ],
  [
    'a create that picks what it uses from the site dependencies',
    site +
      `export default defineService('Example', ({ logging, adapterManager }: Pick<SiteDependencies, 'logging' | 'adapterManager'>) => new Service(logging, adapterManager));`,
  ],
  [
    'a lifecycle create that picks from the site dependencies',
    site +
      `export default defineService('Example', { create({ logging }: Pick<SiteDependencies, 'logging'>) { return new Service(logging); }, start: (service) => service.listen() });`,
  ],
  [
    'a local create function that picks from the site dependencies',
    site +
      `function build({ logging }: Pick<SiteDependencies, 'logging'>) { return new Service(logging); } export default defineService('Example', build);`,
  ],
  [
    'a create that reads the type of its arguments but not their value',
    `export default defineService('Example', function () { const count: (typeof arguments)['length'] = 0; return { count }; });`,
  ],
  [
    'a create that declares types with an arguments key',
    `export default defineService('Example', () => { type Shape = { arguments: string[] }; interface Other { arguments(): void } const shape: Shape = { arguments: [] }; return { shape } as { shape: Shape; other?: Other }; });`,
  ],
  [
    'a create that passes arguments of its own nested function',
    `export default defineService('Example', () => { function log() { return arguments.length; } return { log }; });`,
  ],
  [
    'a lifecycle create written as a method',
    `export default defineService('Example', { create() { return {}; }, start() {} });`,
  ],
  [
    'a local wrapper that delegates to an imported factory',
    site +
      `import { createProbe } from './probe'; export default defineService('Example', ({ logging }: Pick<SiteDependencies, 'logging'>) => createProbe({ logging }));`,
  ],
  [
    'helper definitions and values',
    `const root = defineService('Example', create, { helper() {}, flag: true, literal: 'value' }); export default root;`,
  ],
] as const;
for (const [name, code] of valid) {
  test(`accepts ${name}`, () => {
    const result = lint(prefix + code);
    assert.equal(result.status, 0, JSON.stringify(result.diagnostics));
    assert.deepEqual(result.diagnostics, []);
  });
}

test('accepts an aliased support import', () => {
  const result = lint(
    `import { defineService as managed } from '${helperImport}'; const create = () => ({}); export default managed('Example', create);`,
  );
  assert.equal(result.status, 0, JSON.stringify(result.diagnostics));
});

const rejected = [
  ['named function', `export function helper() {} export default ${factory};`, 'runtimeExport'],
  [
    'named re-export',
    `export { helper } from './actions'; export default ${factory};`,
    'runtimeExport',
  ],
  ['wildcard export', `export * from './actions'; export default ${factory};`, 'runtimeExport'],
  ['default class', 'export default class Example {}', 'defaultExport'],
  ['missing default', 'const root = ' + factory, 'defaultExport'],
  ['hand-written initializer', 'export default { init() {}, service: {} };', 'defaultExport'],
  ['spread initializer', `export default { ...${factory}, extras: {} };`, 'defaultExport'],
  [
    'runtime extras factory',
    `export default defineService('Example', create, getExtras());`,
    'explicitExtras',
  ],
  ['spread extras', `export default defineService('Example', create, { ...helpers });`, 'property'],
  [
    'computed extra',
    `export default defineService('Example', create, { [name]: helper });`,
    'property',
  ],
  [
    'duplicate extra',
    `export default defineService('Example', create, { helper, helper });`,
    'duplicate',
  ],
  [
    'import-time extra invocation',
    `export default defineService('Example', create, { start: schedule() });`,
    'value',
  ],
  [
    'extra instance on import',
    `export default defineService('Example', create, { other: new Service() });`,
    'value',
  ],
  [
    'root extension',
    `const root = ${factory}; Object.assign(root, { other: helper }); export default root;`,
    'escape',
  ],
  [
    'root override through alias',
    `const root = ${factory}; const alias = root; alias.init = helper; export default root;`,
    'mutation',
  ],
  [
    'root property deletion',
    `const root = ${factory}; delete root.service; export default root;`,
    'mutation',
  ],
  ['circular aliases', `const a = b; const b = a; export default a;`, 'alias'],
  [
    'wrapped extra invocation',
    `export default defineService('Example', create, { start: (schedule()) as unknown });`,
    'value',
  ],
  [
    'conditional extra invocation',
    `export default defineService('Example', create, { start: enabled ? schedule() : helper });`,
    'value',
  ],
  [
    'root override with a cast',
    `const root = ${factory}; (root as unknown).init = helper; export default root;`,
    'mutation',
  ],
  [
    'CommonJS named export',
    `const root = ${factory}; exports.helper = helper; export default root;`,
    'mutation',
  ],
  [
    'CommonJS replacement',
    `const root = ${factory}; module.exports = { default: root, helper }; export default root;`,
    'mutation',
  ],
  [
    'CommonJS extension',
    `const root = ${factory}; Object.assign(module.exports, { helper }); export default root;`,
    'escape',
  ],
  [
    'extras extension',
    `const extras = { helper }; const root = defineService('Example', create, extras); Object.assign(extras, { other }); export default root;`,
    'escape',
  ],
  [
    'a create that asks for a dependency outside the site dependencies',
    site + `export default defineService('Example', ({ config }: { config: object }) => config);`,
    'dependencies',
  ],
  [
    'a create that adds a type beside its pick',
    site +
      `export default defineService('Example', ({ logging, request }: Pick<SiteDependencies, 'logging'> & { request: unknown }) => [logging, request]);`,
    'dependencies',
  ],
  [
    'a create that takes the whole site object',
    site +
      `export default defineService('Example', (site: Pick<SiteDependencies, 'logging'>) => new Service(site));`,
    'dependencies',
  ],
  [
    'a lifecycle create that picks from another type',
    site +
      `const build = ({ logging }: Pick<Other, 'logging'>) => logging; export default defineService('Example', { create: build });`,
    'dependencies',
  ],
  [
    'a Pick the root declares, which can add keys',
    site +
      `type Pick<T, K extends keyof T> = { [P in K]: T[P] } & { config: object }; export default defineService('Example', ({ config }: Pick<SiteDependencies, 'logging'>) => config);`,
    'dependencies',
  ],
  [
    'an imported Pick',
    site +
      `import type { Pick } from './pick'; export default defineService('Example', ({ config }: Pick<SiteDependencies, 'logging'>) => config);`,
    'dependencies',
  ],
  [
    'a SiteDependencies the root declares',
    `type SiteDependencies = { config: object }; export default defineService('Example', ({ config }: Pick<SiteDependencies, 'config'>) => config);`,
    'dependencies',
  ],
  [
    'a type parameter named SiteDependencies that shadows the import',
    site +
      `export default defineService('Example', <SiteDependencies extends { config: object }>({ config }: Pick<SiteDependencies, 'config'>) => config);`,
    'dependencies',
  ],
  [
    'a rest element in the Pick pattern',
    site +
      `export default defineService('Example', ({ logging, ...rest }: Pick<SiteDependencies, 'logging'>) => [logging, rest]);`,
    'dependencies',
  ],
  [
    'an overloaded create declaration',
    site +
      `function build(): object; function build({ logging }: Pick<SiteDependencies, 'logging'>): object; function build(dependencies?: Pick<SiteDependencies, 'logging'>) { return { dependencies }; } export default defineService('Example', build);`,
    'unresolvedCreate',
  ],
  [
    'an imported create, which the type check cannot hold to SiteDependencies',
    `import { createProbe } from './probe'; export default defineService('Example', createProbe);`,
    'unresolvedCreate',
  ],
  [
    'an imported create inside a lifecycle',
    `import { createProbe } from './probe'; export default defineService('Example', { create: createProbe, start() {} });`,
    'unresolvedCreate',
  ],
  [
    'an imported lifecycle object',
    `import { lifecycle } from './probe'; export default defineService('Example', lifecycle);`,
    'unresolvedCreate',
  ],
  [
    'a lifecycle getter that returns an imported create',
    `import { createProbe } from './probe'; export default defineService('Example', { get create() { return createProbe; } });`,
    'lifecycle',
  ],
  [
    'an optional override spread after a local create',
    `import { overrides } from './probe'; export default defineService('Example', { create: () => ({}), ...overrides });`,
    'lifecycle',
  ],
  [
    'a spread before a local create',
    `import { hooks } from './probe'; export default defineService('Example', { ...hooks, create: () => ({}) });`,
    'lifecycle',
  ],
  [
    'a computed key that may hold create',
    `import { createProbe } from './probe'; const key: string = 'create'; export default defineService('Example', { create: () => ({}), [key]: createProbe });`,
    'lifecycle',
  ],
  [
    'a computed create key',
    `export default defineService('Example', { ['create']: () => ({}) });`,
    'lifecycle',
  ],
  [
    'a repeated create key',
    `import { createProbe } from './probe'; export default defineService('Example', { create: () => ({}), 'create': createProbe });`,
    'lifecycle',
  ],
  [
    'a local lifecycle binding extended with Object.assign',
    `import { createProbe } from './probe'; const lifecycle = { create: () => ({}) }; Object.assign(lifecycle, { create: createProbe }); export default defineService('Example', lifecycle);`,
    'unresolvedCreate',
  ],
  [
    'a local lifecycle binding written through a member',
    `import { createProbe } from './probe'; const lifecycle: { create: Function } = { create: () => ({}) }; lifecycle.create = createProbe; export default defineService('Example', lifecycle);`,
    'unresolvedCreate',
  ],
  [
    'a local lifecycle binding, even one nothing writes',
    `const hooks = { create: () => ({}) }; export default defineService('Example', hooks);`,
    'unresolvedCreate',
  ],
  [
    'an alias of a local create function',
    `const build = () => ({}); const alias = build; export default defineService('Example', alias);`,
    'unresolvedCreate',
  ],
  [
    'a create bound with let',
    `let build = () => ({}); export default defineService('Example', build);`,
    'unresolvedCreate',
  ],
  [
    'a zero-parameter create that passes arguments to an imported factory',
    `import { createProbe } from './probe'; export default defineService('Example', { create: function () { return createProbe(arguments[0]); } });`,
    'argumentsObject',
  ],
  [
    'a create that reads arguments inside a cast',
    `import { createProbe } from './probe'; export default defineService('Example', function () { return createProbe((arguments as unknown as [object])[0]); });`,
    'argumentsObject',
  ],
  [
    'a create method that spreads its arguments',
    site +
      `import { createProbe } from './probe'; export default defineService('Example', { create({ logging }: Pick<SiteDependencies, 'logging'>) { return createProbe(...arguments, logging); } });`,
    'argumentsObject',
  ],
  [
    'an arrow inside create that reads the arguments of create',
    `import { createProbe } from './probe'; function build() { const run = () => createProbe(arguments[0]); return run(); } export default defineService('Example', build);`,
    'argumentsObject',
  ],
  [
    'an alias chain that ends in an imported lifecycle object',
    `import { lifecycle } from './probe'; const hooks = lifecycle; const definition = hooks; export default defineService('Example', definition);`,
    'unresolvedCreate',
  ],
  [
    'a create returned by a call',
    `export default defineService('Example', makeCreate());`,
    'unresolvedCreate',
  ],
  [
    'nested extras extension',
    `const root = defineService('Example', create, { helper }); Object.assign(root.extras, { other }); export default root;`,
    'escape',
  ],
] as const;
const messages: Record<string, RegExp> = {
  runtimeExport: /Named runtime exports/,
  defaultExport: /Export a default initializer/,
  alias: /resolve to local const/,
  explicitExtras: /explicit object/,
  property: /static names/,
  duplicate: /each extra once/,
  value: /helper references/,
  escape: /declare helpers through extras/,
  mutation: /Do not add, override or remove/,
  dependencies: /one destructured Pick of SiteDependencies/,
  unresolvedCreate: /Pass create as a function written in the call/,
  lifecycle: /no spreads, computed keys or accessors/,
  argumentsObject: /may not read arguments/,
};
for (const [name, code, messageId] of rejected) {
  test(`rejects ${name}`, () => {
    const result = lint(prefix + code);
    assert.equal(result.status, 1, JSON.stringify(result.diagnostics));
    assert.equal(result.diagnostics.length, 1);
    assert.equal(result.diagnostics[0]?.code, 'ghost(service-root-shape)');
    assert.equal(result.diagnostics[0]?.severity, 'error');
    assert.match(result.diagnostics[0]?.message ?? '', messages[messageId]!);
  });
}

test('rejects a lookalike helper imported from another module', () => {
  const result = lint(`import { defineService } from './other'; export default ${factory};`);
  assert.equal(result.status, 1);
  assert.match(result.diagnostics[0]?.message ?? '', messages.defaultExport!);
});

test('rejects extras alias mutations, updates and spread arguments', () => {
  for (const [code, message] of [
    [
      `const root = defineService('Example', create, { helper }); const extras = root.extras; extras.other = helper; export default root;`,
      /Do not add/,
    ],
    [`const root = ${factory}; root['init']++; export default root;`, /Do not add/],
    [`export default defineService(...args);`, /Use defineService/],
  ] as const) {
    const result = lint(prefix + code);
    assert.equal(result.status, 1);
    assert.equal(result.diagnostics.length, 1);
    assert.match(result.diagnostics[0]?.message ?? '', message);
  }
});

for (const kind of ['const', 'let', 'var']) {
  for (const local of [false, true]) {
    test(`rejects mutations through ${local ? 'function-local' : 'top-level'} ${kind} aliases`, () => {
      for (const target of ['root', 'extras']) {
        const declarations = `const extras = { helper }; const root = defineService('Example', create, extras);`;
        const mutation = `${kind} first = ${target}; ${kind} second = first; second.other = helper;`;
        const code =
          prefix +
          declarations +
          (local ? `function run() { ${mutation} }` : mutation) +
          'export default root;';
        const result = lint(code);
        assert.equal(result.status, 1, JSON.stringify(result.diagnostics));
        assert.equal(result.diagnostics.length, 1);
        assert.match(result.diagnostics[0]?.message ?? '', messages.mutation!);
      }
    });
  }
}

test('rejects mutations through an alias assigned after its declaration', () => {
  const result = lint(
    prefix +
      `const root = ${factory}; let alias; alias = root; alias.other = helper; export default root;`,
  );
  assert.equal(result.status, 1);
  assert.equal(result.diagnostics.length, 1);
  assert.match(result.diagnostics[0]?.message ?? '', messages.mutation!);
});

for (const value of ['config.value', "config['value']", 'config?.value']) {
  test(`rejects import-time extras member access: ${value}`, () => {
    const result = lint(
      prefix +
        `const config = { get value() { return helper; } }; export default defineService('Example', create, { helper: ${value} });`,
    );
    assert.equal(result.status, 1);
    assert.equal(result.diagnostics.length, 1);
    assert.match(result.diagnostics[0]?.message ?? '', messages.value!);
  });
}

test('allows deferred extras member access inside a helper', () => {
  const result = lint(
    prefix + `export default defineService('Example', create, { helper: () => config.value });`,
  );
  assert.equal(result.status, 0, JSON.stringify(result.diagnostics));
});

test('reports the offending export position and supports Oxlint inline exceptions', () => {
  const source = prefix + `export default ${factory};\nexport const other = true;`;
  const result = lint(source);
  assert.equal(result.diagnostics[0]?.labels[0]?.span.line, 3);
  assert.equal(result.diagnostics[0]?.labels[0]?.span.column, 1);
  assert.equal(
    lint(
      prefix +
        `export default ${factory};\n// oxlint-disable-next-line ${ruleName}\nexport const other = true;`,
    ).status,
    0,
  );
});

test('does not enforce the root shape on legacy roots or implementation files', () => {
  for (const filename of [
    'ghost/core/server/services/legacy/index.ts',
    'ghost/core/server/services/app-installations/implementation.ts',
    'ghost/core/server/services/app-installations/nested/index.ts',
    'ghost/test/example.ts',
    'clients/admin/example.ts',
  ]) {
    assert.equal(lint('export const ordinary = true;', filename).status, 0, filename);
  }
});

test('enforces the root shape on every root that is not a legacy service', () => {
  // A new service needs no registration: not being listed is what applies the rule.
  for (const filename of [
    'ghost/core/server/services/brand-new/index.ts',
    'ghost/core/server/services/legacy-extra/index.ts',
  ]) {
    const result = lint('export default { init() {}, service: {} };', filename);
    assert.equal(result.status, 1, filename);
    assert.equal(result.diagnostics.length, 1, filename);
    assert.equal(result.diagnostics[0]?.code, `${ruleName.replace('/', '(')})`);
    assert.match(result.diagnostics[0]?.message ?? '', messages.defaultExport!);
  }
  assert.equal(
    lint(prefix + `export default ${factory};`, 'ghost/core/server/services/brand-new/index.ts')
      .status,
    0,
  );
});

test('applies the root shape once a legacy entry is deleted', () => {
  const filename = 'ghost/core/server/services/legacy/index.ts';
  const handWritten = 'export default { init() {}, service: {} };';
  assert.equal(lint(handWritten, filename).status, 0);
  assert.equal(lint(handWritten, filename, JSON.stringify({ services: {} })).status, 1);
});

test('fails instead of skipping roots when the legacy service inventory cannot be read', () => {
  for (const inventory of [null, '[]', JSON.stringify({ services: { legacy: 'yes' } })]) {
    const result = lint(prefix + `export default ${factory};`, undefined, inventory);
    assert.equal(result.status, 1, String(inventory));
    assert.match(result.stdout, /legacy-service-inventory\.yaml/, String(inventory));
  }
});

test('configures the rule for every service root with the support helper', () => {
  const overrides = config.overrides.filter(
    (override: { rules: Record<string, unknown> }) => override.rules[ruleName],
  );
  assert.deepEqual(
    overrides.map((override: { files: string[] }) => override.files),
    [['ghost/core/server/services/*/index.ts']],
    'The legacy service inventory decides which roots are exempt, not a list of paths',
  );
  const settings = overrides[0].rules[ruleName];
  assert.equal(settings[0], 'error');
  assert.equal(
    settings[1].helperImport,
    path
      .relative('ghost/core/server/services/example', 'ghost/core/support/define-service')
      .split(path.sep)
      .join('/'),
  );
});
