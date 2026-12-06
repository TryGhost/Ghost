#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import semver from 'semver';
import { z } from 'zod';

import { isTestFixtureExport } from '../scripts/lib/contract-exports.ts';
import { ROOT_DIR } from '../scripts/lib/constants.ts';
import { isValidPackageName } from '../scripts/lib/package-template.ts';

const FORMATTER = fileURLToPath(new URL('./bin/oxfmt', import.meta.resolve('oxfmt/package.json')));
const CONTRACTS_README = 'contracts/README.md';
const DEFAULT_VERSION = '0.1.0';

const USAGE = `Usage: pnpm gx contract promote <name> [options]

Make the repository changes that promote the pre-public contract at
contracts/<name> to a public package, as contracts/README.md describes. A
maintainer decides to promote a contract; this command does not make that
decision. It then prints the steps that need a person.

Arguments:
  <name>               Unscoped contract name, such as "app-contracts".

Options:
  --version <semver>   First public version. Default: ${DEFAULT_VERSION}.
  -h, --help           Show this help.`;

// The fields promotion reads; every other field passes through unchanged.
const ManifestSchema = z.looseObject({
  name: z.string(),
  private: z.unknown().optional(),
  exports: z.record(z.string(), z.unknown()),
  publishConfig: z.looseObject({}).optional(),
});

/**
 * Promotes contracts/<name> under `rootDir`: removes `private`, sets the first
 * version, adds `publishConfig.exports`, marks the contract public in the
 * package table, and records the first changeset with `pnpm change`. Checks
 * everything before it writes anything. Returns whether the contract's README
 * already has a Compatibility section.
 */
export function promoteContract({
  name,
  version = DEFAULT_VERSION,
  rootDir,
}: {
  name: string;
  version?: string;
  rootDir: string;
}): { hasCompatibility: boolean } {
  if (!isValidPackageName(name)) {
    throw new Error(`Invalid contract name "${name}". Use the unscoped kebab-case name.`);
  }
  if (!semver.valid(version)) {
    throw new Error(`Invalid version "${version}". Use a semver version such as 0.1.0.`);
  }

  const directory = `contracts/${name}`;
  const manifestPath = join(rootDir, directory, 'package.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`${directory}/package.json does not exist.`);
  }
  const raw: object = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const parsed = ManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `${directory}/package.json needs a string name and an exports object: ${z.prettifyError(parsed.error)}`,
    );
  }
  const manifest = parsed.data;
  if (manifest.name !== `@tryghost/${name}`) {
    throw new Error(`${directory}/package.json must be named @tryghost/${name}.`);
  }
  if (manifest.private !== true) {
    throw new Error(`@tryghost/${name} is already public.`);
  }

  // The package table records which contracts are meant to be published.
  const readmePath = join(rootDir, CONTRACTS_README);
  const lines = readFileSync(readmePath, 'utf8').split('\n');
  const row = lines.findIndex((line) => line.startsWith(`| [\`${name}\`](${name}) `));
  const cells = row === -1 ? [] : lines[row]!.split('|');
  const status = cells[2]?.trim();
  if (status !== 'Pre-public') {
    throw new Error(
      `${CONTRACTS_README} must list ${name} as Pre-public in its package table (found ${status ? `"${status}"` : 'no row'}). Only a pre-public contract is promoted.`,
    );
  }
  cells[2] = ' Public ';
  lines[row] = cells.join('|');
  const readme = execFileSync(
    process.execPath,
    [FORMATTER, '--config', '.oxfmtrc.json', '--stdin-filepath', CONTRACTS_README],
    { cwd: rootDir, input: lines.join('\n'), encoding: 'utf8' },
  );

  // Rebuild the manifest in its original key order (Zod's output puts the
  // schema's keys first), with publishConfig after exports.
  const promoted: Record<string, unknown> = {};
  for (const key of Object.keys(raw)) {
    const value = manifest[key];
    if (key === 'private' || key === 'publishConfig') {
      continue;
    }
    promoted[key] = key === 'version' ? version : value;
    if (key === 'exports') {
      promoted.publishConfig = {
        ...manifest.publishConfig,
        exports: Object.fromEntries(
          Object.entries(manifest.exports).filter(
            ([entryPoint, entry]) => !isTestFixtureExport(entryPoint, entry),
          ),
        ),
      };
    }
  }

  writeFileSync(manifestPath, `${JSON.stringify(promoted, null, 2)}\n`);
  writeFileSync(readmePath, readme);

  const summary = `Made the package public at ${version}, which is published by hand the first time.`;
  const change = spawnSync(
    'pnpm',
    ['change', '--bump', 'none', '--summary', summary, `@tryghost/${name}`],
    { cwd: rootDir, stdio: 'inherit' },
  );
  if (change.status !== 0) {
    throw new Error(
      `Updated ${directory}/package.json and ${CONTRACTS_README}, but pnpm change failed. Record the changeset with:\n  pnpm change --bump none --summary "${summary}" @tryghost/${name}`,
    );
  }

  return {
    hasCompatibility: /^## Compatibility$/m.test(
      readFileSync(join(rootDir, directory, 'README.md'), 'utf8'),
    ),
  };
}

function steps(name: string, version: string, hasCompatibility: boolean) {
  const pkg = `@tryghost/${name}`;
  return `
\x1b[32m✓ Promoted ${pkg} to a public contract at ${version}\x1b[0m

  - contracts/${name}/package.json: removed "private", set the version and added
    publishConfig.exports
  - ${CONTRACTS_README}: marked ${name} Public in the package table
  - .changeset/: added a "none" changeset that records the first version

Before the pull request:
  1. ${
    hasCompatibility
      ? `Check that the Compatibility section of contracts/${name}/README.md is current.`
      : `Add a Compatibility section to contracts/${name}/README.md: what Ghost will support
     for third parties, as contracts/metafield-types/README.md does.`
  }
  2. pnpm lint:contracts && pnpm lint:versioning && pnpm change check
  3. A maintainer confirms the compatibility decision when reviewing the pull request.

After it merges, someone with access to the @tryghost npm organisation:
  1. Creates the npm package before the next weekly release tag, from the merged commit:
       pnpm --filter ${pkg} build
       pnpm --filter ${pkg} publish --access public
  2. Sets up trusted publishing on npm, no more than two days before the release that
     first publishes a changeset version: GitHub Actions, organization TryGhost,
     repository Ghost, workflow publish-packages.yml, environment npm-release, and
     allow npm publish as well as staged publishing.
  3. Checks that publish-packages.yml published that version and npm lists it.

See ${CONTRACTS_README}#promote-a-pre-public-contract.
`;
}

if (import.meta.main) {
  const fail = (message: string): never => {
    process.stderr.write(`\n\x1b[31m${message}\x1b[0m\n\n${USAGE}\n`);
    process.exit(1);
  };
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      version: { type: 'string', default: DEFAULT_VERSION },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    process.stdout.write(`${USAGE}\n`);
    process.exit(0);
  }
  const name = positionals[0] ?? fail('Missing contract name.');
  if (positionals.length > 1) {
    fail(`Unexpected argument "${positionals[1]}".`);
  }
  try {
    const { hasCompatibility } = promoteContract({
      name,
      version: values.version,
      rootDir: ROOT_DIR,
    });
    process.stdout.write(steps(name, values.version, hasCompatibility));
  } catch (error) {
    fail((error as Error).message);
  }
}
