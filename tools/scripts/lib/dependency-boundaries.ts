import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import path from 'node:path';
import type { ICruiseResult, IViolation } from 'dependency-cruiser';
import { z } from 'zod';
import {
  type LegacyService,
  readLegacyServices,
  servicesRoot,
} from '../../configs/oxlint/legacy-services.ts';

export const knownViolationsFile = '.dependency-cruiser-known-violations.json';
const servicePrefix = `${servicesRoot}/`;
// The rules a legacy service may defer or list as known violations. Every
// other rule, such as the framework rules, gates every file.
const serviceRules = z.enum([
  'service-dependencies',
  'service-own-root',
  'service-unresolved',
  'specialist-dependencies',
]);
// Known violations are a legacy service's dependencies, a Core file that reads
// an instance through the legacy registry, recorded against the accessor it
// imports, or a Core file that imports the adapter manager re-export in
// server/services/adapter-manager/.
const knownViolationSchema = z.union([
  z.strictObject({
    rule: serviceRules,
    from: z.string().startsWith(servicePrefix),
    to: z.string().min(1),
  }),
  z.strictObject({
    rule: z.literal('legacy-registry-accessors'),
    from: z.string().startsWith('ghost/core/'),
    // An accessor, never the module that registers.
    to: z.string().regex(/^ghost\/core\/legacy-registry\/(?!index\.ts$)[^/]+\.ts$/),
  }),
  z.strictObject({
    rule: z.literal('adapter-manager-re-export'),
    from: z.string().startsWith('ghost/core/'),
    to: z.literal(`${servicePrefix}adapter-manager/index.ts`),
  }),
]);
type KnownViolation = z.infer<typeof knownViolationSchema>;
type LegacyServices = Map<string, LegacyService>;

const isServiceRule = (rule: string) => serviceRules.safeParse(rule).success;
const serviceName = (file: string) => file.slice(servicePrefix.length).split('/')[0]!;
// Some legacy services change too often for a file-level list to hold: it would
// go stale between a pull request opening and merging. Their inventory entry
// says `dependencyChecks: deferred`. Their findings under the service rules stay
// in reports but neither fail lint nor appear in the known-violations file.
// Transitional: exists until all services can gate their dependency checks.
// Delete when no service has `dependencyChecks: deferred`.
const isDeferred = (rule: string, file: string, legacy: LegacyServices) =>
  isServiceRule(rule) &&
  file.startsWith(servicePrefix) &&
  legacy.get(serviceName(file))?.deferred === true;

// External package locations vary between pnpm stores and CI. Keep their exact
// import specifier (including subpaths); local and workspace targets stay resolved
// so moving either end of an internal dependency needs explicit review.
export function dependencyIdentity(violation: IViolation) {
  return {
    rule: violation.rule.name,
    from: violation.from,
    to:
      /(^|\/)node_modules\//.test(violation.to) && violation.unresolvedTo
        ? violation.unresolvedTo
        : violation.to,
  };
}

const key = ({ rule, from, to }: { rule: string; from: string; to: string }) =>
  JSON.stringify([rule, from, to]);

// Only a legacy service can have known violations of the service rules. A
// service that is not listed in the legacy service inventory is checked from
// its first commit.
export function readKnownViolations(
  repository: string,
  legacy: LegacyServices = readLegacyServices(repository),
): KnownViolation[] {
  const known = z
    .array(knownViolationSchema)
    .parse(JSON.parse(readFileSync(path.join(repository, knownViolationsFile), 'utf8')));
  const seen = new Set<string>();
  for (const item of known) {
    if (isDeferred(item.rule, item.from, legacy)) {
      throw new Error(
        `${knownViolationsFile}: ${item.from} belongs to a service with deferred enforcement. Remove the entry.`,
      );
    }
    if (isServiceRule(item.rule) && !legacy.has(serviceName(item.from))) {
      throw new Error(
        `${knownViolationsFile}: ${item.from} does not belong to a legacy service. Remove the entry.`,
      );
    }
    if (seen.has(key(item))) {
      throw new Error(
        `${knownViolationsFile}: duplicate entry for ${item.from} → ${item.to} [${item.rule}].`,
      );
    }
    seen.add(key(item));
  }
  return known;
}

export function compareKnownViolations(
  graph: ICruiseResult,
  known: KnownViolation[],
  legacy: LegacyServices,
) {
  const current = new Set(graph.summary.violations.map((item) => key(dependencyIdentity(item))));
  const accepted = new Set(known.map(key));
  const deferred = graph.summary.violations.filter((item) =>
    isDeferred(item.rule.name, item.from, legacy),
  );
  return {
    newViolations: graph.summary.violations.filter(
      (item) => !deferred.includes(item) && !accepted.has(key(dependencyIdentity(item))),
    ),
    stale: known.filter((item) => !current.has(key(item))),
    deferred,
  };
}

// In the roots Ghost compiles in place, the scan skips a JavaScript file beside
// a TypeScript file of the same name as build output (sourceExclusions()), so a
// committed one would run without being checked. In framework the scan reads
// such a JavaScript file, but an import of the .js resolves to the TypeScript,
// so the graph links the importer to a file Node does not load. Build output is
// never committed, so every tracked pair in these roots is an error.
// Outside a Git repository nothing is committed and there is nothing to
// report. Any other Git failure stops the check, so it cannot pass without
// having looked.
export function committedBuildOutput(repository: string) {
  const result = spawnSync(
    'git',
    [
      'ls-files',
      '-z',
      '--',
      'ghost/core',
      'ghost/bootstrap',
      'ghost/shared',
      'ghost/bin',
      'framework',
    ],
    {
      cwd: repository,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      // Git's messages are matched below, so keep them untranslated.
      env: { ...process.env, LC_ALL: 'C' },
    },
  );
  if (result.error) {
    throw new Error(`Could not list tracked files: ${result.error.message}`);
  }
  if (result.status !== 0) {
    if (/not a git repository/i.test(result.stderr)) {
      return [];
    }
    throw new Error(
      `Could not list tracked files (git exit ${result.status}): ${result.stderr.trim()}`,
    );
  }
  const tracked = new Set(result.stdout.split('\0'));
  return [...tracked].flatMap((file) => {
    const match = /^(.*)\.([cm]?)js$/.exec(file);
    if (!match) {
      return [];
    }
    // The same pairs the scan skips: .ts and .tsx emit .js, .mts .mjs and .cts .cjs.
    const [, stem, kind] = match;
    const sources = kind ? [`${stem}.${kind}ts`] : [`${stem}.ts`, `${stem}.tsx`];
    const source = sources.find((candidate) => tracked.has(candidate));
    return source ? [{ file, source }] : [];
  });
}

// Every folder in ghost/shared/ is a shared module, and its index.ts is the
// entry file the shape rule checks. A folder without one, such as one holding
// only a README, or with a directory of that name, would escape that rule.
export function sharedModulesWithoutEntry(repository: string) {
  const shared = path.join(repository, 'ghost/shared');
  if (!existsSync(shared)) {
    return [];
  }
  // A symlinked folder is not a module: sharedModuleSymlinks rejects it.
  return readdirSync(shared, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `ghost/shared/${entry.name}`)
    .filter(
      (folder) =>
        !statSync(path.join(repository, folder, 'index.ts'), { throwIfNoEntry: false })?.isFile(),
    )
    .sort();
}

// The scan records a file under its real path, so a file reached through a
// symlink in ghost/shared/, such as a linked module folder or a linked
// index.ts, would be checked as code outside it. Nothing there may be a link.
export function sharedModuleSymlinks(repository: string) {
  const shared = path.join(repository, 'ghost/shared');
  if (!existsSync(shared)) {
    return [];
  }
  // A recursive listing does not follow links, so it reports each one.
  return readdirSync(shared, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isSymbolicLink())
    .map((entry) =>
      path.relative(repository, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'),
    )
    .sort();
}

// Runtime imports in ghost/shared/ must not form a cycle; a type-only import,
// and any import in a declaration file, runs nothing. Each group of files that
// reach each other through runtime imports is one cycle, found as a strongly
// connected component (Tarjan).
const typeOnly = new Set(['type-only', 'type-import']);
export function sharedRuntimeCycles(graph: ICruiseResult) {
  const inShared = (file: string) =>
    file.startsWith('ghost/shared/') && !/\.d\.[cm]?ts$/.test(file);
  const imports = new Map(
    graph.modules
      .filter(({ source }) => inShared(source))
      .map(({ source, dependencies }) => [
        source,
        dependencies
          .filter(
            ({ resolved, dependencyTypes }) =>
              inShared(resolved) && !dependencyTypes.some((type) => typeOnly.has(type)),
          )
          .map(({ resolved }) => resolved),
      ]),
  );
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const visit = (file: string) => {
    order.set(file, order.size);
    low.set(file, order.get(file)!);
    stack.push(file);
    for (const next of imports.get(file) ?? []) {
      if (!order.has(next)) {
        visit(next);
        low.set(file, Math.min(low.get(file)!, low.get(next)!));
      } else if (stack.includes(next)) {
        low.set(file, Math.min(low.get(file)!, order.get(next)!));
      }
    }
    if (low.get(file) === order.get(file)) {
      const group = stack.splice(stack.indexOf(file));
      if (group.length > 1 || imports.get(file)!.includes(file)) {
        cycles.push(group.sort());
      }
    }
  };
  for (const file of imports.keys()) {
    if (!order.has(file)) {
      visit(file);
    }
  }
  return cycles.sort();
}

// dependency-cruiser loads the `typescript` package only if it can find it, and
// carries on without it: it then skips TypeScript files or reads their type-only
// imports as ordinary ones, and reports different violations with no error.
// Whether it finds the package depends on how the scan was started. In pnpm's
// default layout here, dependency-cruiser sits in a store outside the
// repository and finds `typescript` only through the NODE_PATH and module hook
// that pnpm sets for what it runs. In the layout CI and Docker use, it finds the
// root's `typescript` by walking up from node_modules.
//
// Returns the compiler a scan used, such as `typescript@6.0.3`, from the
// transpilers its report lists under summary.environment, or undefined when it
// had none. A compiler dependency-cruiser can find but not load is listed as
// available, with `-` for its version. Its own missing-compiler warning does not
// cover that case and does not fail the scan.
export function scannerTypeScript(transpilers: unknown) {
  const found = z
    .array(z.object({ name: z.string(), available: z.boolean(), currentVersion: z.string() }))
    .safeParse(transpilers)
    .data?.find(({ name }) => name === 'typescript');
  return found?.available && found.currentVersion.startsWith('typescript@')
    ? found.currentVersion
    : undefined;
}

export const missingTypeScript =
  'dependency-cruiser could not load the `typescript` package. Without it the scan skips TypeScript files or reads type-only imports as ordinary imports, and reports different violations. Run the scan through pnpm, for example `pnpm lint:boundaries`. If that fails too, run `pnpm install`.';

// Lint and contributor reports use this single scan and known-violations file.
// Reports retain all findings; only lint uses the comparison to decide success.
// Given files, only they and what they import are scanned, as the commit hook
// does. A partial scan cannot tell whether a known violation is gone, so it
// reports none as stale.
export function readDependencyBoundaries(repository: string, files: string[] = []) {
  const legacy = readLegacyServices(repository);
  const known = readKnownViolations(repository, legacy);
  const manifest = findPackageJSON('dependency-cruiser', import.meta.url);
  if (!manifest) {
    throw new Error('dependency-cruiser is not installed.');
  }
  const { bin } = z
    .object({ bin: z.object({ depcruise: z.string() }) })
    .parse(JSON.parse(readFileSync(manifest, 'utf8')));
  const cli = path.join(path.dirname(manifest), bin.depcruise);
  const result = spawnSync(
    process.execPath,
    [
      cli,
      // A checkout without one of the optional roots, such as a test fixture,
      // has none to scan. Scanning a root directly also covers files nothing
      // in Core or the apps imports yet, such as framework tests and the
      // ghost/bin tools.
      ...(files.length
        ? files
        : [
            'ghost/core',
            'clients',
            ...['ghost/bootstrap', 'ghost/shared', 'ghost/bin', 'framework', 'contracts'].filter(
              (root) => existsSync(path.join(repository, root)),
            ),
          ]),
      '--config',
      '.dependency-cruiser.cjs',
      '--output-type',
      'json',
    ],
    {
      cwd: repository,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || `Dependency analysis failed (exit ${result.status}).`);
  }
  if (result.stderr) {
    process.stderr.write(result.stderr);
  }
  const graph: ICruiseResult = JSON.parse(result.stdout);
  // The scan succeeds without TypeScript, so its report is checked, not its exit.
  if (!scannerTypeScript(graph.summary?.environment?.transpilersFound)) {
    throw new Error(missingTypeScript);
  }
  // The full scan must find modules. A file list can be empty of them, when
  // every file given is one the scan skips.
  if (!Array.isArray(graph.modules) || !Array.isArray(graph.summary?.violations)) {
    throw new Error('Dependency analysis returned an invalid report.');
  }
  if (!files.length && !graph.modules.length) {
    throw new Error('Dependency analysis returned no modules.');
  }
  const comparison = compareKnownViolations(graph, known, legacy);
  return {
    graph,
    ...comparison,
    stale: files.length ? [] : comparison.stale,
    buildOutput: committedBuildOutput(repository),
    missingEntries: sharedModulesWithoutEntry(repository),
    symlinks: sharedModuleSymlinks(repository),
    cycles: sharedRuntimeCycles(graph),
  };
}
