import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATIONS_PATH = 'ghost/core/server/data/migrations/versions';
const VERSIONS_DIR = '/migrations/versions/';
const INIT_PATH = 'ghost/core/server/data/migrations/init';
const PACKAGE_JSON_PATH = 'ghost/package.json';

interface MinorVersion {
  major: number;
  minor: number;
}

interface SafeVersion extends MinorVersion {
  raw: string;
  safe: string;
}

interface PublishedVersion extends MinorVersion {
  tag: string;
}

/**
 * Run a git command with the given arguments and return its trimmed stdout.
 * Throws an Error including stderr/stdout on failure so callers can surface a
 * useful message instead of an opaque exec error.
 */
function runGit(args: string[]): string {
  try {
    // stderr piped, not inherited: the fallback below probes a ref that may
    // not exist, and git's complaint should reach the thrown error, not the log.
    return execFileSync('git', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (error) {
    const failure = error as Error & { stderr?: string | Buffer; stdout?: string | Buffer };
    const stderr = failure.stderr ? failure.stderr.toString().trim() : '';
    const stdout = failure.stdout ? failure.stdout.toString().trim() : '';
    const message = stderr || stdout || failure.message;
    throw new Error(`Failed to run "git ${args.join(' ')}": ${message}`);
  }
}

/**
 * Parse a version folder name like "6.28" into {major, minor} numbers.
 */
function parseVersionFolder(folder: string): MinorVersion | null {
  const match = folder.match(/^(\d+)\.(\d+)$/);
  if (!match) {
    return null;
  }
  return { major: Number(match[1]), minor: Number(match[2]) };
}

/**
 * Extract the safe version (major.minor) from the package.json version string.
 * e.g. "6.28.0-rc.0" → {major: 6, minor: 28}
 */
function getSafeVersion(): SafeVersion {
  const packageJsonPath = path.resolve(import.meta.dirname, '../../../', PACKAGE_JSON_PATH);
  const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) as { version: string };
  const match = pkg.version.match(/^(\d+)\.(\d+)/);
  if (!match) {
    throw new Error(`Unable to parse version from ${PACKAGE_JSON_PATH}: ${pkg.version}`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    raw: pkg.version,
    safe: match[0],
  };
}

function recordedName(file: string): string {
  return file.replace(/\.([cm]?)ts$/, '.$1js');
}

// Parses `git diff --name-status -z`, whose paths are never quoted.
function parseNameStatus(nameStatus: string) {
  const fields = nameStatus.split('\0').filter(Boolean);
  const entries: [status: string, from: string, to?: string][] = [];
  while (fields.length > 0) {
    const status = fields.shift()!;
    const from = fields.shift()!;
    entries.push(/^[RC]/.test(status) ? [status, from, fields.shift()] : [status, from]);
  }
  return entries;
}

/**
 * Migrations added by a `git diff --name-status` listing. A rename counts as
 * an add unless it keeps its path within the versions directory, so moving
 * the whole directory adds nothing but moving a file into a version folder does.
 *
 * knex-migrator records a TypeScript migration under its compiled name, so
 * converting `x.js` to `x.ts` in place adds nothing, however git pairs the
 * files up: a rename, a delete plus an add, or a rename across two similar files.
 */
function addedMigrations(nameStatus: string): string[] {
  const versionsRelative = (file: string) => {
    const index = file.indexOf(VERSIONS_DIR);
    return index === -1 ? null : file.slice(index + VERSIONS_DIR.length);
  };

  const entries = parseNameStatus(nameStatus);
  const removed = new Set(
    entries
      .filter(([status]) => status === 'D' || status.startsWith('R'))
      .map(([, from]) => recordedName(from)),
  );

  return entries
    .filter(([status, from, to]) => {
      const added = status === 'A' ? from : status.startsWith('R') ? to : undefined;
      if (!added?.startsWith(MIGRATIONS_PATH + '/') || removed.has(recordedName(added))) {
        return false;
      }
      return status === 'A' || versionsRelative(from) !== versionsRelative(added);
    })
    .map(([status, from, to]) => (status === 'A' ? from : to!));
}

/**
 * Resolve the last published stable version from git tags (matching the logic
 * used by tools/gx/create-migration.ts). Returns null if no stable tag is
 * found (e.g. a shallow checkout without tags).
 */
function getLastPublishedMinor(): PublishedVersion | null {
  try {
    const tag = runGit([
      'describe',
      '--tags',
      '--abbrev=0',
      '--match',
      'v[0-9]*.[0-9]*.[0-9]*',
      '--exclude',
      'v*-*',
    ]);
    const match = tag.match(/^v(\d+)\.(\d+)/);
    if (!match) {
      return null;
    }
    return {
      major: Number(match[1]),
      minor: Number(match[2]),
      tag,
    };
  } catch (error) {
    console.log(`Unable to resolve last published tag: ${(error as Error).message}`);
    return null;
  }
}

/**
 * Compare two {major, minor} version objects.
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 */
function compareVersions(a: MinorVersion, b: MinorVersion): number {
  if (a.major !== b.major) {
    return a.major > b.major ? 1 : -1;
  }
  if (a.minor !== b.minor) {
    return a.minor > b.minor ? 1 : -1;
  }
  return 0;
}

/**
 * Check 1: No migration version folders should exceed the package.json version.
 * This catches orphaned folders that knex-migrator would skip.
 */
function checkOrphanedFolders(safeVersion: SafeVersion): string | null {
  const migrationsDir = path.resolve(import.meta.dirname, '../../../', MIGRATIONS_PATH);
  const folders = fs
    .readdirSync(migrationsDir)
    .filter((f) => fs.statSync(path.join(migrationsDir, f)).isDirectory())
    .filter((f) => /^\d+\.\d+$/.test(f));

  const orphaned = folders.filter((folder) => {
    const folderVersion = parseVersionFolder(folder);
    return folderVersion && compareVersions(folderVersion, safeVersion) > 0;
  });

  if (orphaned.length > 0) {
    return (
      `Migration folders exceed package.json version (${safeVersion.raw}, safe: ${safeVersion.safe}): ${orphaned.join(', ')}\n` +
      'Run `pnpm gx generate migration <slug>` from the repository root (tools/gx/create-migration.ts handles the version bump automatically), ' +
      'or manually bump package.json to the next minor rc.'
    );
  }
  return null;
}

/**
 * Check 3: New migration files in this PR must be placed in a folder that is
 * strictly greater than the last published stable version's minor.
 *
 * knex-migrator filters migrations by the installed Ghost version's
 * major.minor — so a migration added to a folder that's already been published
 * (e.g. dropping a 6.35/ migration into a PR after v6.35.0 has shipped) will
 * be silently skipped for any user who has already migrated past 6.35.
 *
 * This mirrors tools/gx/create-migration.ts, which always targets at
 * least lastPublishedMinor + 1 when picking the folder for a new migration.
 *
 * Falls back to the package.json safe version as a floor if the last published
 * tag can't be resolved (e.g. a checkout without tags), which is the looser
 * pre-patch-RC check.
 */
function checkStalePlacements(
  safeVersion: SafeVersion,
  lastPublishedMinor: PublishedVersion | null,
  nameStatus: string,
): string | null {
  const newFiles = addedMigrations(nameStatus);

  if (newFiles.length === 0) {
    return null;
  }

  const stale: { file: string; folder: string }[] = [];

  for (const file of newFiles) {
    // Extract the version folder from the path
    // e.g. ghost/core/server/data/migrations/versions/6.27/some-migration.js → 6.27
    const relativePath = file.replace(MIGRATIONS_PATH + '/', '');
    const folderName = relativePath.split('/')[0] ?? '';
    const folderVersion = parseVersionFolder(folderName);

    if (!folderVersion) {
      continue;
    }

    // A migration is stale if it's in a folder at or below lastPublishedMinor
    // (i.e. already shipped). When lastPublishedMinor is unavailable, fall
    // back to safeVersion - any folder strictly below safe is still wrong.
    const isStale = lastPublishedMinor
      ? compareVersions(folderVersion, lastPublishedMinor) <= 0
      : compareVersions(folderVersion, safeVersion) < 0;

    if (isStale) {
      stale.push({ file, folder: folderName });
    }
  }

  if (stale.length > 0) {
    const fileList = stale.map((s) => `  ${s.file} (in ${s.folder}/)`).join('\n');
    const versionContext = lastPublishedMinor
      ? `Last published version is ${lastPublishedMinor.tag}, so new migrations must be in a folder above ${lastPublishedMinor.major}.${lastPublishedMinor.minor}/.`
      : `The current package version is ${safeVersion.raw} (safe: ${safeVersion.safe}), so new migrations should be in the ${safeVersion.safe}/ folder.`;
    return (
      `New migration(s) added to already-released version folders:\n${fileList}\n\n` +
      `${versionContext}\n` +
      'Migrations in older folders will not run for users who have already migrated past that version.\n' +
      'Run `pnpm gx generate migration <slug>` from the repository root to create new migrations in the correct folder.'
    );
  }

  return null;
}

/**
 * The folder that migrations in `versions/next` are recorded under: the minor
 * that a minor release would cut from the package version. A prerelease of
 * `X.Y.0` is released as `X.Y.0`, and every other version moves to the minor after it.
 *
 * This is `nextMigrationsVersion()` in tools/scripts/release/next-migrations.ts
 * without semver, because this script runs in CI before dependencies are
 * installed. A test keeps the two equal.
 *
 * Examples:
 *   6.82.1-rc.0 → 6.83
 *   6.83.0-rc.0 → 6.83
 *   6.82.0      → 6.83
 */
export function nextMigrationsFolder(packageVersion: string): string {
  const match = packageVersion.match(/^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/);
  if (!match) {
    throw new Error(`Unable to parse version from ${PACKAGE_JSON_PATH}: ${packageVersion}`);
  }
  const [, major, minor, patch, prerelease] = match;
  return prerelease && patch === '0' ? `${major}.${minor}` : `${major}.${Number(minor) + 1}`;
}

/**
 * Check 2: `versions/next` must not hold migrations while the numbered folder
 * they are recorded under exists. knex-migrator would record both under the
 * same version, so it refuses to run. The numbered folder is from before
 * `versions/next` was in use, or was made by hand.
 *
 * @param versionFolders - the names in the versions directory
 * @param nextHasMigrations - whether versions/next holds a file that is not a dot file
 * @param packageVersion - the version in ghost/package.json
 */
export function checkNextFolderCollision(
  versionFolders: string[],
  nextHasMigrations: boolean,
  packageVersion: string,
): string | null {
  if (!nextHasMigrations) {
    return null;
  }
  const folder = nextMigrationsFolder(packageVersion);
  if (!versionFolders.includes(folder)) {
    return null;
  }
  return (
    `Unreleased migrations found in both versions/next and versions/${folder}.\n` +
    `Move the migrations in versions/${folder} into versions/next and delete the folder. ` +
    'They stay recorded under the same version, so they do not run again.'
  );
}

/**
 * Check 4: Init scripts must not be added, removed or renamed. A new one can
 * mark pending versioned migrations as applied on upgrade without running
 * them, and test DB builders skip the existing two by position. Editing a
 * script in place, or converting it between .js and .ts, is fine.
 */
export function checkInitScripts(nameStatus: string): string | null {
  const before = new Set<string>();
  const after = new Set<string>();
  const addInit = (set: Set<string>, file?: string) => {
    if (file?.startsWith(INIT_PATH + '/')) {
      set.add(recordedName(file));
    }
  };

  for (const [status, from, to] of parseNameStatus(nameStatus)) {
    if (status === 'D' || status.startsWith('R')) {
      addInit(before, from);
    }
    addInit(after, status === 'A' ? from : status.startsWith('R') ? to : undefined);
  }

  const changed = [
    ...[...before].filter((file) => !after.has(file)).map((file) => `  removed ${file}`),
    ...[...after].filter((file) => !before.has(file)).map((file) => `  added ${file}`),
  ];
  if (changed.length === 0) {
    return null;
  }
  return (
    `Init scripts added, removed or renamed:\n${changed.join('\n')}\n\n` +
    'On upgrade, knex-migrator runs a new init script and then marks every pending migration as applied ' +
    'without running it. Put schema changes in a versioned migration instead.'
  );
}

/**
 * The PR's changes as a `git diff --name-status` listing against its merge-base.
 */
function prNameStatus(baseSha: string, compareSha: string): string {
  let mergeBaseSha;
  try {
    mergeBaseSha = runGit(['merge-base', baseSha, compareSha]);
  } catch (error) {
    throw new Error(
      `Unable to determine merge-base for ${baseSha} and ${compareSha}. ` +
        `Ensure the base branch history is available in the checkout.\n${(error as Error).message}`,
    );
  }

  // No pathspec: rename detection needs both sides in the diff, so a moved
  // migrations directory reads as renames rather than adds.
  return runGit(['diff', '--name-status', '-z', '--find-renames', mergeBaseSha, compareSha]);
}

/**
 * Entry point. Runs the orphaned-folder check unconditionally and the
 * stale-placement and init checks when PR_BASE_SHA / PR_COMPARE_SHA env vars are
 * present. Aggregates failures into a single thrown error so the CI job
 * reports every problem at once.
 */
function main() {
  const safeVersion = getSafeVersion();
  const lastPublishedMinor = getLastPublishedMinor();
  const errors: string[] = [];

  // Check 1: Orphaned folders (no git context needed)
  const orphanedError = checkOrphanedFolders(safeVersion);
  if (orphanedError) {
    errors.push(orphanedError);
  }

  // Check 2: versions/next beside the folder its migrations are recorded under (no git context needed)
  const versionsDir = path.resolve(import.meta.dirname, '../../../', MIGRATIONS_PATH);
  const nextDir = path.join(versionsDir, 'next');
  const collisionError = checkNextFolderCollision(
    fs.readdirSync(versionsDir),
    fs.existsSync(nextDir) && fs.readdirSync(nextDir).some((file) => !file.startsWith('.')),
    safeVersion.raw,
  );
  if (collisionError) {
    errors.push(collisionError);
  }

  // Check 3: Stale placements (needs git context, only on PRs).
  // `pull_request.base.sha` (PR_BASE_SHA) freezes when the event fires and goes
  // stale as the base branch moves on; prefer the live tip of the base ref,
  // which this job's workflow fetches right before running.
  const baseRef = process.env.PR_BASE_REF;
  let baseSha = process.env.PR_BASE_SHA;
  if (baseRef) {
    try {
      baseSha = runGit(['rev-parse', '--verify', `origin/${baseRef}^{commit}`]);
    } catch {
      // The ref was not fetched in this checkout; the payload SHA still works.
    }
  }
  const compareSha = process.env.PR_COMPARE_SHA || process.env.GITHUB_SHA;

  if (baseSha && compareSha) {
    const nameStatus = prNameStatus(baseSha, compareSha);
    const staleError = checkStalePlacements(safeVersion, lastPublishedMinor, nameStatus);
    if (staleError) {
      errors.push(staleError);
    }
    const initError = checkInitScripts(nameStatus);
    if (initError) {
      errors.push(initError);
    }
  } else {
    console.log('No PR context (PR_BASE_SHA not set). Skipping stale placement and init checks.');
  }

  if (errors.length > 0) {
    throw new Error(`Migration integrity check failed:\n\n${errors.join('\n\n')}`);
  }

  const lastPublishedSummary = lastPublishedMinor
    ? `, last published: ${lastPublishedMinor.tag}`
    : '';
  console.log(
    `Migration integrity checks passed (package version: ${safeVersion.raw}, safe: ${safeVersion.safe}${lastPublishedSummary}).`,
  );
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
