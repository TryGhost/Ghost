import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

import { PRIVATE_PACKAGE_VERSION, ROOT_DIR } from '../lib/constants.ts';
import { getWorkspacePackages } from '../lib/pnpm.ts';

// Checks the package rules in framework/README.md for each package under
// framework/, and that every Nx target that reads Ghost code importing a
// framework package builds that package first. framework/README.md lists what
// is checked here and what is left to review.

// The scripts framework/README.md requires. Framework owns this list: it starts
// from the same commands as packages/, but changes to the packages/ rules do
// not change it.
const requiredScripts = {
  build: 'tsc',
  'test:unit': 'NODE_ENV=testing vitest run --coverage',
  'test:types': 'tsc --noEmit -p test/tsconfig.json',
  test: "pnpm run '/^test:/'",
  'lint:code': 'eslint src/ --cache',
  'lint:test': 'eslint test/ --cache',
  lint: "pnpm run '/^lint:/'",
};

interface FrameworkPackage {
  directory: string;
  manifest: Record<string, unknown>;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const same = (actual: unknown, expected: unknown) =>
  JSON.stringify(actual) === JSON.stringify(expected);

export function readFrameworkPackages(root: string): FrameworkPackage[] {
  const framework = path.join(root, 'framework');
  if (!existsSync(framework)) {
    return [];
  }
  return readdirSync(framework, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `framework/${entry.name}`)
    .filter((directory) => existsSync(path.join(root, directory, 'package.json')))
    .sort()
    .map((directory) => ({
      directory,
      manifest: JSON.parse(readFileSync(path.join(root, directory, 'package.json'), 'utf8')),
    }));
}

export async function checkFrameworkPackages(root: string): Promise<string[]> {
  const errors: string[] = [];
  const workspaceNames = new Set((await getWorkspacePackages(root)).map(({ name }) => name));
  const ghostImports = (() => {
    const manifest = JSON.parse(readFileSync(path.join(root, 'ghost/package.json'), 'utf8'));
    return isObject(manifest.imports) ? manifest.imports : {};
  })();

  for (const { directory, manifest } of readFrameworkPackages(root)) {
    const name = path.basename(directory);
    const at = `${directory}/package.json`;
    const expect = (field: string, actual: unknown, expected: unknown) => {
      if (!same(actual, expected)) {
        errors.push(`${at}: ${field} must be ${JSON.stringify(expected)}`);
      }
    };

    expect('name', manifest.name, `@tryghost/${name}`);
    expect('version', manifest.version, PRIVATE_PACKAGE_VERSION);
    expect('private', manifest.private, true);
    expect('type', manifest.type, 'module');
    expect('files', manifest.files, ['build']);
    for (const field of ['main', 'types', 'ghostPackage']) {
      if (field in manifest) {
        errors.push(`${at}: remove ${field}; framework packages have no root export`);
      }
    }

    // One explicit export per category, with its conditions in this order.
    const exports = isObject(manifest.exports) ? manifest.exports : {};
    if (!Object.keys(exports).length) {
      errors.push(`${at}: exports must list each category, such as "./async"`);
    }
    for (const [key, value] of Object.entries(exports)) {
      const category = /^\.\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(key)?.[1];
      if (!category) {
        errors.push(
          `${at}: exports["${key}"] is not a category. Export each category as "./<category>", with no root (".") or wildcard export.`,
        );
        continue;
      }
      expect(`exports["${key}"]`, value, {
        source: `./src/${category}/index.ts`,
        types: `./build/${category}/index.d.ts`,
        default: `./build/${category}/index.js`,
      });
      if (!existsSync(path.join(root, directory, 'src', category, 'index.ts'))) {
        errors.push(`${at}: exports["${key}"] has no src/${category}/index.ts`);
      }
    }

    const scripts = isObject(manifest.scripts) ? manifest.scripts : {};
    for (const [script, command] of Object.entries(requiredScripts)) {
      expect(`scripts.${script}`, scripts[script], command);
    }
    const nx = isObject(manifest.nx) && isObject(manifest.nx.targets) ? manifest.nx.targets : {};
    expect('nx.targets.build.outputs', isObject(nx.build) ? nx.build.outputs : undefined, [
      '{projectRoot}/build',
    ]);

    for (const section of [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ] as const) {
      const dependencies = isObject(manifest[section]) ? manifest[section] : {};
      for (const [dependency, version] of Object.entries(dependencies)) {
        if (workspaceNames.has(dependency)) {
          if (version !== 'workspace:*') {
            errors.push(`${at}: ${section}.${dependency} is a workspace package; use workspace:*`);
          }
        } else if (typeof version !== 'string' || !version.startsWith('catalog:')) {
          errors.push(`${at}: ${section}.${dependency} is an external package; use catalog:`);
        }
      }
    }

    // The default-export ban lives in the shared framework ESLint config.
    const eslintConfig = path.join(root, directory, 'eslint.config.mjs');
    const config = existsSync(eslintConfig) ? readFileSync(eslintConfig, 'utf8') : '';
    if (
      !/^import \{ ?frameworkConfig ?\} from '@internal\/cfg-eslint';$/m.test(config) ||
      !/^export default frameworkConfig\(\);$/m.test(config)
    ) {
      errors.push(
        `${directory}/eslint.config.mjs: must be \`export default frameworkConfig();\` from @internal/cfg-eslint`,
      );
    }

    if (ghostImports[`#${name}/*`] !== `@tryghost/${name}/*`) {
      errors.push(
        `ghost/package.json: imports must map "#${name}/*" to "@tryghost/${name}/*", the only way Ghost imports ${directory}`,
      );
    }
    // The boundary scan accepts any alias import of a framework file, so the
    // canonical alias must be the only one that reaches the package.
    for (const [alias, target] of Object.entries(ghostImports)) {
      if (
        alias !== `#${name}/*` &&
        new RegExp(`@tryghost/${name}(/|$)|(^|/)${directory}(/|$)`).test(JSON.stringify(target))
      ) {
        errors.push(
          `ghost/package.json: imports["${alias}"] reaches ${directory}. Ghost imports it only through "#${name}/*".`,
        );
      }
    }
  }
  return errors;
}

// Cached targets that read files importing a framework package without
// building it, because nothing they run resolves the import to the build.
// Each entry is reviewed; a stale entry is an error.
export const sourceOnlyTargets: Record<string, string> = {
  'ghost:lint': 'ESLint parses each file on its own and resolves no imports.',
  'ghost:test':
    "Runs Ghost's Vitest unit tests, which resolve framework packages to source through the `source` condition.",
  'ghost-monorepo:lint:boundaries':
    'dependency-cruiser resolves framework packages to source through the `source` condition.',
};

const code = /\.(?:[cm]?[jt]sx?)$/;

// Every file in a package's src/, relative to the repository root.
function sourceFiles(root: string, directory: string): string[] {
  const absolute = path.join(root, directory);
  if (!existsSync(absolute)) {
    return [];
  }
  return readdirSync(absolute, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'),
    );
}

// A file that imports `#<name>/*` or `@tryghost/<name>` depends on the build:
// the alias resolves to the package's build output without the `source` condition.
// This reads the import text, so it also counts imports in JSDoc types and comments.
export async function checkFrameworkBuilds(
  root: string,
  exemptions: Record<string, string> = sourceOnlyTargets,
): Promise<string[]> {
  const packages = readFrameworkPackages(root).map(({ directory, manifest }) => ({
    name: path.basename(directory),
    directory,
    project: String(manifest.name),
  }));
  if (!packages.length) {
    return [];
  }
  // Nx reads its workspace root once, when it loads.
  process.env.NX_WORKSPACE_ROOT_PATH = root;
  process.env.NX_DAEMON = 'false';
  const { createProjectGraphAsync } = await import('nx/src/project-graph/project-graph.js');
  const { HashPlanInspector } = await import('nx/src/hasher/hash-plan-inspector.js');

  const specifier = new RegExp(
    `^(?:#|@tryghost/)(${packages.map(({ name }) => name).join('|')})(?:/|$)`,
  );
  const imported = new Map<string, Set<string>>();
  const importsOf = (file: string) => {
    if (!imported.has(file)) {
      const names = new Set<string>();
      if (code.test(file) && !file.startsWith('framework/')) {
        const source = readFileSync(path.join(root, file), 'utf8');
        // Imports, exports, require() and import() calls and types, and in
        // JavaScript the import() types of JSDoc comments, which tsc resolves too.
        // Strings that only look like imports, such as test fixtures, are not imports.
        const jsdoc: string[] = [];
        if (/\.[cm]?jsx?$/.test(file)) {
          const visit = (node: ts.Node): void => {
            if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
              jsdoc.push((node.argument.literal as ts.StringLiteral).text);
            }
            for (const doc of (node as { jsDoc?: ts.JSDoc[] }).jsDoc ?? []) {
              visit(doc);
            }
            ts.forEachChild(node, visit);
          };
          visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS));
        }
        for (const found of [
          ...ts.preProcessFile(source, true, true).importedFiles.map(({ fileName }) => fileName),
          ...jsdoc,
        ]) {
          const name = specifier.exec(found)?.[1];
          if (name) {
            names.add(name);
          }
        }
      }
      imported.set(file, names);
    }
    return imported.get(file)!;
  };

  const graph = await createProjectGraphAsync({ exitOnError: false });
  // The target's own inputs: without project dependencies, `^` inputs match
  // nothing. A file only a dependency's inputs reach is that project's concern.
  const declared = new HashPlanInspector(
    {
      ...graph,
      dependencies: Object.fromEntries(Object.keys(graph.dependencies).map((key) => [key, []])),
    },
    root,
  );
  const complete = new HashPlanInspector(graph, root);
  await declared.init();
  await complete.init();

  const errors: string[] = [];
  const unused = new Set(Object.keys(exemptions));
  for (const [project, node] of Object.entries(graph.nodes)) {
    if (node.data.root.startsWith('framework/')) {
      continue;
    }
    for (const [target, configuration] of Object.entries(node.data.targets ?? {})) {
      // Only a cached target has its inputs hashed, and CI runs cached targets.
      if (!configuration.cache) {
        continue;
      }
      const task = `${project}:${target}`;
      const reasons = new Map<string, string>();
      for (const file of declared.inspectTaskInputs({ project, target })[task]?.files ?? []) {
        for (const name of importsOf(file)) {
          if (!reasons.has(name)) {
            reasons.set(name, file);
          }
        }
      }
      if (!reasons.size) {
        continue;
      }
      if (task in exemptions) {
        unused.delete(task);
        continue;
      }
      const plan = complete.inspectTaskInputs({ project, target });
      for (const { name, directory, project: dependency } of packages) {
        const file = reasons.get(name);
        if (!file) {
          continue;
        }
        if (!(`${dependency}:build` in plan)) {
          errors.push(
            `${task} reads ${file}, which imports ${dependency}, but does not build it first. Add { "projects": ["${dependency}"], "target": "build" } to its dependsOn.`,
          );
        }
        const hashed = new Set(plan[task]?.files);
        if (sourceFiles(root, `${directory}/src`).some((source) => !hashed.has(source))) {
          errors.push(
            `${task} reads ${file}, which imports ${dependency}, but does not hash its source. Add "{workspaceRoot}/${directory}/src/**/*" to its inputs.`,
          );
        }
      }
    }
  }
  for (const task of unused) {
    errors.push(
      `${task} is listed in sourceOnlyTargets but reads no file that imports a framework package. Remove it.`,
    );
  }
  return errors;
}

if (import.meta.main) {
  const errors = [
    ...(await checkFrameworkPackages(ROOT_DIR)),
    ...(await checkFrameworkBuilds(ROOT_DIR)),
  ];
  if (errors.length) {
    console.error(`Framework check failed:\n\n${errors.join('\n')}`);
    process.exitCode = 1;
  } else {
    console.log(
      `Framework packages follow framework/README.md, and every cached Nx target that reads an import of one builds it first.`,
    );
  }
}
