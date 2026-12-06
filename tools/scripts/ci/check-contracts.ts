import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import semver from 'semver';
import ts from 'typescript';

import { ROOT_DIR, PRIVATE_PACKAGE_VERSION } from '../lib/constants.ts';
import { applyPackageTemplateTokens, isValidPackageName } from '../lib/package-template.ts';
import {
  getPublishablePackages,
  getWorkspace,
  getWorkspacePackages,
  type WorkspaceManifest,
  type WorkspacePackage,
} from '../lib/pnpm.ts';
import { checkVersioningIgnore, type NamedManifest } from './check-versioning-ignore.ts';

// The package rules for contracts/, stated in contracts/README.md. They are
// kept apart from the packages/ golden path on purpose: contracts have their
// own rules, such as being published once they face third parties.
//
// A contract's state is its `private` field: `true` makes it private (either
// pre-public or first-party only; their rules are identical), anything else
// makes it public.

type JsonObject = Record<string, unknown>;

// These expectations intentionally remain independent of contracts/_template,
// so a change to the template cannot redefine the rules and approve itself.
const REQUIRED_SCRIPTS = {
  build: 'tsc',
  'test:unit': 'NODE_ENV=testing vitest run --coverage',
  'test:types': 'tsc --noEmit -p test/tsconfig.json',
  test: "pnpm run '/^test:/'",
  'lint:code': 'eslint src/ --cache',
  'lint:test': 'eslint test/ --cache',
  lint: "pnpm run '/^lint:/'",
};
const REQUIRED_DEV_DEPENDENCIES = {
  '@internal/cfg-eslint': 'workspace:*',
  '@internal/cfg-typescript': 'workspace:*',
  '@internal/cfg-vitest': 'workspace:*',
  '@types/node': 'catalog:',
  '@typescript/native': 'catalog:',
  '@vitest/coverage-v8': 'catalog:',
  eslint: 'catalog:',
  typescript: 'catalog:',
  vitest: 'catalog:',
};
const DEPENDENCY_SECTIONS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const;
const REPOSITORY_URL = 'git+https://github.com/TryGhost/Ghost.git';
const TEMPLATE_DIRECTORY = 'contracts/_template';

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const sameKeys = (value: JsonObject, keys: readonly string[]) =>
  isDeepStrictEqual(Object.keys(value), keys);

async function exists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readJson(filePath: string): Promise<unknown> {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

/** The `<path>` of `./src/<path>.ts`, or undefined for any other target. */
function sourceStem(target: unknown): string | undefined {
  if (typeof target !== 'string') {
    return undefined;
  }
  const stem = /^\.\/src\/(.+)\.ts$/.exec(target)?.[1];
  return stem === undefined || stem.split('/').includes('..') || stem.includes('*')
    ? undefined
    : stem;
}

/**
 * A test-fixture export: served from source to consumers' tests, with only the
 * `source` and `types` conditions, both pointing at the same file under
 * `test/fixtures/`. `files` keeps it out of the published package, and a public
 * contract leaves it out of `publishConfig.exports`.
 */
export function isTestFixtureExport(entryPoint: string, entry: unknown): boolean {
  return (
    /^\.\/test\/fixtures(?:\/|$)/.test(entryPoint) &&
    isObject(entry) &&
    sameKeys(entry, ['source', 'types']) &&
    typeof entry.source === 'string' &&
    entry.source === entry.types &&
    /^\.\/test\/fixtures\/(?:(?!\.\.\/)[^*])+\.ts$/.test(entry.source)
  );
}

class ContractCheck {
  readonly errors: string[] = [];
  private readonly rootDirectory: string;
  private readonly directory: string;
  private readonly manifest: JsonObject;
  private readonly manifestPath: string;

  constructor(rootDirectory: string, directory: string, manifest: JsonObject) {
    this.rootDirectory = rootDirectory;
    this.directory = directory;
    this.manifest = manifest;
    this.manifestPath = `${directory}/package.json`;
  }

  private error(message: string) {
    this.errors.push(`${this.manifestPath}: ${message}`);
  }

  private expect(actual: unknown, expected: unknown, field: string) {
    if (!isDeepStrictEqual(actual, expected)) {
      this.error(`${field} must be ${JSON.stringify(expected)}`);
    }
  }

  private async fileExists(target: string) {
    return exists(path.join(this.rootDirectory, this.directory, target));
  }

  /** Rules every contract follows, whatever its state. */
  async checkCommonRules(workspaceNames: Set<string>) {
    const { manifest } = this;
    if (
      typeof manifest.name !== 'string' ||
      !manifest.name.startsWith('@tryghost/') ||
      !isValidPackageName(manifest.name.slice('@tryghost/'.length))
    ) {
      this.error('name must use the @tryghost/<kebab-case-name> form');
    }
    this.expect(manifest.type, 'module', 'type');
    this.expect(manifest.files, ['build'], 'files');

    await this.checkExports();
    await this.checkImports();

    const scripts = isObject(manifest.scripts) ? manifest.scripts : {};
    for (const [script, expected] of Object.entries(REQUIRED_SCRIPTS)) {
      this.expect(scripts[script], expected, `scripts.${script}`);
    }
    const devDependencies = isObject(manifest.devDependencies) ? manifest.devDependencies : {};
    for (const [dependency, expected] of Object.entries(REQUIRED_DEV_DEPENDENCIES)) {
      this.expect(devDependencies[dependency], expected, `devDependencies.${dependency}`);
    }
    this.expect(
      (manifest.nx as { targets?: { build?: { outputs?: unknown } } } | undefined)?.targets?.build
        ?.outputs,
      ['{projectRoot}/build'],
      'nx.targets.build.outputs',
    );

    for (const section of DEPENDENCY_SECTIONS) {
      const dependencies = isObject(manifest[section]) ? manifest[section] : {};
      for (const [dependency, version] of Object.entries(dependencies)) {
        if (workspaceNames.has(dependency)) {
          if (version !== 'workspace:*') {
            this.error(`${section}.${dependency} must use workspace:*`);
          }
        } else if (typeof version !== 'string' || !version.startsWith('catalog:')) {
          // The default catalog or a named one, such as catalog:react17.
          this.error(`${section}.${dependency} must use catalog: (an external dependency)`);
        }
      }
    }

    await this.checkConfigFiles();
    for (const folder of ['src', 'test']) {
      for (const file of await this.findJavaScriptFiles(folder)) {
        this.error(`${folder}/ must be TypeScript only (${file})`);
      }
    }
  }

  private async checkExports() {
    const { exports } = this.manifest;
    if (!isObject(exports)) {
      this.error('exports must define explicit entry points');
      return;
    }
    if (!isObject(exports['.'])) {
      this.error('exports must define the "." entry point');
    }

    for (const [entryPoint, entry] of Object.entries(exports)) {
      const field = `exports.${entryPoint}`;
      // Node refuses to load a package whose exports mix "." keys with others.
      if (entryPoint !== '.' && !entryPoint.startsWith('./')) {
        this.error(`${field} must be "." or a subpath starting with "./"`);
        continue;
      }
      if (entryPoint.includes('*')) {
        this.error(`${field} must name one entry point, not a pattern`);
        continue;
      }
      if (isTestFixtureExport(entryPoint, entry)) {
        if (!(await this.fileExists((entry as JsonObject).source as string))) {
          this.error(`${field}.source does not exist`);
        }
        continue;
      }
      if (!isObject(entry) || !sameKeys(entry, ['source', 'types', 'default'])) {
        this.error(
          `${field} conditions must be source, types, default in that order (only a test-fixture export under ./test/fixtures may have just source and types)`,
        );
        continue;
      }
      const stem = sourceStem(entry.source);
      if (stem === undefined) {
        this.error(`${field}.source must point to ./src/<path>.ts`);
        continue;
      }
      this.expect(entry.types, `./build/${stem}.d.ts`, `${field}.types`);
      this.expect(entry.default, `./build/${stem}.js`, `${field}.default`);
      if (!(await this.fileExists(entry.source as string))) {
        this.error(`${field}.source does not exist (${entry.source as string})`);
      }
      if (entryPoint === '.') {
        this.expect(this.manifest.main, `build/${stem}.js`, 'main');
        this.expect(this.manifest.types, `build/${stem}.d.ts`, 'types');
      }
    }
  }

  /**
   * The one `imports` shape allowed: a module that picks its runtime with
   * `browser` and `node` conditions, as `#phone-lib` does. `source` holds the
   * same three conditions pointing at src/, and each build target matches its
   * source.
   */
  private async checkImports() {
    const { imports } = this.manifest;
    if (imports === undefined) {
      return;
    }
    if (!isObject(imports)) {
      this.error('imports must be an object');
      return;
    }
    const conditions = ['browser', 'node', 'default'];
    for (const [specifier, entry] of Object.entries(imports)) {
      const field = `imports.${specifier}`;
      if (
        !isObject(entry) ||
        !sameKeys(entry, ['source', ...conditions]) ||
        !isObject(entry.source) ||
        !sameKeys(entry.source, conditions)
      ) {
        this.error(
          `${field} must have source, browser, node, default conditions, with source holding browser, node, default`,
        );
        continue;
      }
      for (const condition of conditions) {
        const target = entry.source[condition];
        const stem = sourceStem(target);
        if (stem === undefined) {
          this.error(`${field}.source.${condition} must point to ./src/<path>.ts`);
          continue;
        }
        this.expect(entry[condition], `./build/${stem}.js`, `${field}.${condition}`);
        if (!(await this.fileExists(target as string))) {
          this.error(`${field}.source.${condition} does not exist (${target as string})`);
        }
      }
    }
  }

  private async checkConfigFiles() {
    const read = async (file: string) => {
      if (!(await this.fileExists(file))) {
        this.error(`missing ${file}`);
        return undefined;
      }
      return readFile(path.join(this.rootDirectory, this.directory, file), 'utf8');
    };
    const readConfig = async (file: string) => {
      const text = await read(file);
      if (text === undefined) {
        return undefined;
      }
      // As TypeScript reads it, so comments and trailing commas are allowed.
      const { config, error } = ts.parseConfigFileTextToJson(file, text) as {
        config?: unknown;
        error?: ts.Diagnostic;
      };
      if (error) {
        this.error(`invalid ${file} (${ts.flattenDiagnosticMessageText(error.messageText, ' ')})`);
        return undefined;
      }
      if (!isObject(config)) {
        this.error(`invalid ${file} (not an object)`);
        return undefined;
      }
      return config;
    };

    const tsconfig = await readConfig('tsconfig.json');
    if (tsconfig) {
      this.expect(
        {
          extends: tsconfig.extends,
          rootDir: (tsconfig.compilerOptions as JsonObject | undefined)?.rootDir,
          outDir: (tsconfig.compilerOptions as JsonObject | undefined)?.outDir,
          include: tsconfig.include,
        },
        {
          extends: '@internal/cfg-typescript/esm.json',
          rootDir: 'src',
          outDir: 'build',
          include: ['src/**/*'],
        },
        'tsconfig.json (extends, compilerOptions.rootDir, compilerOptions.outDir, include)',
      );
      // The build must emit what exports point to.
      if ((tsconfig.compilerOptions as JsonObject | undefined)?.noEmit !== undefined) {
        this.error('tsconfig.json must not set compilerOptions.noEmit');
      }
    }
    const testTsconfig = await readConfig('test/tsconfig.json');
    if (testTsconfig) {
      this.expect(
        {
          extends: testTsconfig.extends,
          rootDir: (testTsconfig.compilerOptions as JsonObject | undefined)?.rootDir,
          noEmit: (testTsconfig.compilerOptions as JsonObject | undefined)?.noEmit,
          include: testTsconfig.include,
        },
        {
          extends: '../tsconfig.json',
          rootDir: '..',
          noEmit: true,
          include: ['../src/**/*', '**/*'],
        },
        'test/tsconfig.json (extends, compilerOptions.rootDir, compilerOptions.noEmit, include)',
      );
    }

    for (const [file, moduleName, factory] of [
      ['eslint.config.mjs', '@internal/cfg-eslint', 'nodeLibConfig'],
      ['vitest.config.ts', '@internal/cfg-vitest', 'createVitestConfig'],
    ] as const) {
      const text = await read(file);
      const imported = new RegExp(
        `^\\s*import\\s*\\{\\s*${factory}\\s*\\}\\s*from\\s*['"]${moduleName}['"];?\\s*$`,
        'm',
      );
      const exported = new RegExp(`^\\s*export\\s+default\\s+${factory}\\s*\\(`, 'm');
      if (text !== undefined && !(imported.test(text) && exported.test(text))) {
        this.error(`${file} must export ${factory}(…) from ${moduleName}`);
      }
    }
  }

  private async findJavaScriptFiles(folder: string): Promise<string[]> {
    const directory = path.join(this.rootDirectory, this.directory, folder);
    if (!(await exists(directory))) {
      return [];
    }
    const entries = await readdir(directory, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && /\.(?:c|m)?jsx?$/.test(entry.name))
      .map((entry) =>
        path.relative(
          path.join(this.rootDirectory, this.directory),
          path.join(entry.parentPath, entry.name),
        ),
      )
      .sort();
  }

  checkPrivateRules() {
    this.expect(this.manifest.version, PRIVATE_PACKAGE_VERSION, 'version');
    this.expect(this.manifest.private, true, 'private');
  }

  checkPublicRules(publishable: Set<string>) {
    const { manifest } = this;
    if (typeof manifest.version !== 'string' || !semver.valid(manifest.version)) {
      this.error(`public, so version must be semver (found ${JSON.stringify(manifest.version)})`);
    }

    if (isObject(manifest.exports)) {
      const published = Object.fromEntries(
        Object.entries(manifest.exports).filter(
          ([entryPoint, entry]) => !isTestFixtureExport(entryPoint, entry),
        ),
      );
      // Serialized, so the order of entry points and conditions counts too.
      if (
        JSON.stringify((manifest.publishConfig as { exports?: unknown } | undefined)?.exports) !==
        JSON.stringify(published)
      ) {
        this.error(
          'public, so publishConfig.exports must mirror exports, in the same order, without test-fixture exports',
        );
      }
    }

    // npm provenance ties the published package to this source.
    const repository = isObject(manifest.repository) ? manifest.repository : {};
    this.expect(repository.url, REPOSITORY_URL, 'repository.url');
    this.expect(repository.directory, this.directory, 'repository.directory');

    if (!publishable.has(manifest.name as string)) {
      this.error(
        'public, but not published by the changeset lane (publish-packages.yml): it is private or listed in versioning.ignore',
      );
    }
  }
}

/**
 * Checks every contract under contracts/, and the contracts/_template used by
 * `pnpm gx generate contract`, against the rules for its state. Returns error
 * messages.
 */
export async function checkContracts(rootDirectory: string): Promise<string[]> {
  let workspace: WorkspaceManifest;
  let packages: WorkspacePackage[];
  let publishable: Set<string>;
  try {
    workspace = await getWorkspace(rootDirectory);
    packages = await getWorkspacePackages(rootDirectory);
    publishable = new Set(
      (await getPublishablePackages(workspace, rootDirectory)).map(({ name }) => name),
    );
  } catch (error) {
    const { stderr, message } = error as Error & { stderr?: string };
    return [`Unable to list pnpm workspace packages (${stderr?.trim() || message})`];
  }

  const workspaceNames = new Set(packages.map(({ name }) => name));
  const contracts = packages
    .map((pkg) => ({ ...pkg, dir: pkg.dir.split(path.sep).join('/') }))
    .filter(({ dir }) => dir.startsWith('contracts/'))
    .sort((a, b) => a.dir.localeCompare(b.dir));

  // The same check `pnpm lint:versioning` runs, reported here for contracts.
  const rootManifest = (await readJson(path.join(rootDirectory, 'package.json'))) as NamedManifest;
  const versioningErrors = await checkVersioningIgnore(workspace, [
    rootManifest,
    ...packages.map(({ manifest }) => manifest),
  ]);

  const errors: string[] = [];
  for (const { dir, manifest } of contracts) {
    const check = new ContractCheck(rootDirectory, dir, manifest);
    await check.checkCommonRules(workspaceNames);
    if (manifest.private === true) {
      check.checkPrivateRules();
    } else {
      check.checkPublicRules(publishable);
    }
    errors.push(
      ...check.errors,
      ...versioningErrors
        .filter((error) => error.startsWith(`${manifest.name}: `))
        .map(
          (error) =>
            `${dir}/package.json: lint:versioning: ${error.slice(manifest.name.length + 2)}`,
        ),
    );
  }

  // The template is not a workspace member; check what it generates.
  const templateManifestPath = path.join(rootDirectory, TEMPLATE_DIRECTORY, 'package.json');
  try {
    const manifest = JSON.parse(
      applyPackageTemplateTokens(await readFile(templateManifestPath, 'utf8'), {
        name: 'template',
        directory: TEMPLATE_DIRECTORY,
        description: 'Template contract',
      }),
    ) as JsonObject;
    const check = new ContractCheck(rootDirectory, TEMPLATE_DIRECTORY, manifest);
    await check.checkCommonRules(workspaceNames);
    check.checkPrivateRules();
    errors.push(...check.errors);
  } catch (error) {
    errors.push(
      `${TEMPLATE_DIRECTORY}/package.json: unreadable or invalid JSON (${(error as Error).message})`,
    );
  }

  return errors;
}

if (import.meta.main) {
  const errors = await checkContracts(ROOT_DIR);
  if (errors.length > 0) {
    console.error(
      `Contract package check failed (see contracts/README.md):\n\n${errors.join('\n')}`,
    );
    process.exitCode = 1;
  } else {
    console.log('Every contract follows the package rules for its state.');
  }
}
