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
function runGit(args: string[], cwd?: string): string {
  try {
    // stderr piped, not inherited: the fallback below probes a ref that may
    // not exist, and git's complaint should reach the thrown error, not the log.
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (error) {
    const failure = error as Error & { stderr?: string | Buffer; stdout?: string | Buffer };
    const stderr = failure.stderr ? failure.stderr.toString().trim() : '';
    const stdout = failure.stdout ? failure.stdout.toString().trim() : '';
    const message = stderr || stdout || failure.message;
    throw new Error(`Failed to run "git ${args.join(' ')}": ${message}`, { cause: error });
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
 * Resolve the last published stable version from git tags. Returns null if no stable tag is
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
      'Unreleased migrations belong in versions/next. Move the migrations in these folders there and delete the folders.'
    );
  }
  return null;
}

/**
 * Check 3: New migration files in this PR must be in `versions/next`. A
 * release moves them into a numbered folder, so a pull request that adds a
 * file to a numbered folder either targets a released version, where
 * knex-migrator skips it for anyone already past that version, or makes a
 * second place for unreleased migrations.
 *
 * A file moved out of `versions/next` under the same name may go into a
 * numbered folder that is not released yet. The release asks for that move by
 * hand when a migration was recorded under an earlier folder than the one it
 * would use, such as after a promotion to a new major.
 *
 * "Released" is at or below the last published tag. Without tags, such as in a
 * shallow checkout, it falls back to below the package version, which is looser.
 */
export function checkNewMigrationPlacements(
  safeVersion: SafeVersion,
  lastPublishedMinor: PublishedVersion | null,
  nameStatus: string,
): string | null {
  const nextPrefix = `${MIGRATIONS_PATH}/next/`;
  const movedOutOfNext = new Set(
    parseNameStatus(nameStatus)
      .filter(
        ([status, from]) =>
          (status === 'D' || status.startsWith('R')) && from.startsWith(nextPrefix),
      )
      .map(([, from]) => recordedName(path.posix.basename(from))),
  );

  const misplaced: string[] = [];
  const stale: string[] = [];

  for (const file of addedMigrations(nameStatus)) {
    // e.g. ghost/core/server/data/migrations/versions/6.27/some-migration.js → 6.27
    const folderName = file.replace(MIGRATIONS_PATH + '/', '').split('/')[0] ?? '';
    // knex-migrator skips dot files, and reads every other name here as a version folder.
    if (folderName === 'next' || folderName.startsWith('.')) {
      continue;
    }

    // A name that is not `major.minor`, such as `6.83.0` or a misspelt `next`, is no place
    // for a migration either: the checks here and the release only know `major.minor`.
    const folderVersion = parseVersionFolder(folderName);
    if (!folderVersion || !movedOutOfNext.has(recordedName(path.posix.basename(file)))) {
      misplaced.push(`  ${file}`);
      continue;
    }

    const isReleased = lastPublishedMinor
      ? compareVersions(folderVersion, lastPublishedMinor) <= 0
      : compareVersions(folderVersion, safeVersion) < 0;
    if (isReleased) {
      stale.push(`  ${file}`);
    }
  }

  const errors: string[] = [];
  if (misplaced.length > 0) {
    errors.push(
      `New migration(s) added outside versions/next:\n${misplaced.join('\n')}\n\n` +
        'New migrations belong in versions/next, and the next release moves them into a numbered folder.\n' +
        'Run `pnpm gx generate migration <slug>` from the repository root to create them there.',
    );
  }
  if (stale.length > 0) {
    const versionContext = lastPublishedMinor
      ? `Last published version is ${lastPublishedMinor.tag}, so every folder up to ${lastPublishedMinor.major}.${lastPublishedMinor.minor}/ is already released.`
      : `The current package version is ${safeVersion.raw} (safe: ${safeVersion.safe}), so every folder below ${safeVersion.safe}/ is already released.`;
    errors.push(
      `Migration(s) moved from versions/next into already-released version folders:\n${stale.join('\n')}\n\n` +
        `${versionContext}\n` +
        'Migrations in those folders will not run for users who have already migrated past that version.',
    );
  }
  return errors.length > 0 ? errors.join('\n\n') : null;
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
 * What Check 2 needs to know about the tree that merging `headSha` into
 * `baseSha` makes. The pull request's own tree is not enough: the base branch
 * may have gained a numbered folder, or migrations in `versions/next`, since
 * the pull request branched off, and each side passes Check 2 on its own.
 *
 * Returns null when the two do not merge cleanly. The pull request then has to
 * take the base branch in, after which its own tree is the merged one. Throws
 * when git cannot merge them at all, so that the check is never skipped unseen.
 *
 * @param cwd - the repository to read, the current directory by default
 */
export function readMergedMigrations(
  baseSha: string,
  headSha: string,
  cwd?: string,
): { versionFolders: string[]; nextHasMigrations: boolean; packageVersion: string } | null {
  let tree: string;
  try {
    tree = runGit(['merge-tree', '--write-tree', baseSha, headSha], cwd);
  } catch (error) {
    // On a conflict git exits with 1 and still prints the tree it made. It also exits with 1,
    // and prints no tree, for a commit it cannot read.
    const { status, stdout } = (error as Error).cause as { status?: number; stdout?: string };
    if (status === 1 && stdout?.trim()) {
      return null;
    }
    throw error;
  }
  const list = (dir: string) => {
    try {
      return runGit(['ls-tree', '--name-only', `${tree}:${dir}`], cwd)
        .split('\n')
        .filter(Boolean);
    } catch {
      // The directory is not in the tree.
      return [];
    }
  };
  const pkg = JSON.parse(runGit(['show', `${tree}:${PACKAGE_JSON_PATH}`], cwd)) as {
    version: string;
  };
  return {
    versionFolders: list(MIGRATIONS_PATH),
    nextHasMigrations: list(`${MIGRATIONS_PATH}/next`).some((file) => !file.startsWith('.')),
    packageVersion: pkg.version,
  };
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
 * Entry point. Runs the orphaned-folder and next-folder checks unconditionally and the
 * new migration placement, init and merged next-folder checks when PR_BASE_SHA /
 * PR_COMPARE_SHA env vars are present. Aggregates failures into a single thrown error so the CI job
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

  // Check 3: New migration placements (needs git context, only on PRs).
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
    const placementError = checkNewMigrationPlacements(safeVersion, lastPublishedMinor, nameStatus);
    if (placementError) {
      errors.push(placementError);
    }
    const initError = checkInitScripts(nameStatus);
    if (initError) {
      errors.push(initError);
    }

    // Check 2 again, on the tree this pull request makes once it is merged.
    const merged = collisionError ? null : readMergedMigrations(baseSha, compareSha);
    const mergedCollisionError =
      merged &&
      checkNextFolderCollision(
        merged.versionFolders,
        merged.nextHasMigrations,
        merged.packageVersion,
      );
    if (mergedCollisionError) {
      errors.push(
        `Once merged into ${baseRef ?? 'the base branch'}: ${mergedCollisionError}\n` +
          'Take the base branch into this pull request first.',
      );
    }
  } else {
    console.log(
      'No PR context (PR_BASE_SHA not set). Skipping new migration placement and init checks.',
    );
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
