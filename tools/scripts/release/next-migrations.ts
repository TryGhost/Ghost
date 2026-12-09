import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import semver from 'semver';

const NEXT_FOLDER = 'next';

type NextMigrationsOptions = {
  versionsDir: string;
  packageVersion: string;
  newVersion: string;
};

type NextMigrations = { folder: string; files: string[] };

/**
 * The version folder that unreleased migrations are recorded under: the minor
 * that a minor release would cut from this package version. knex-migrator
 * records every migration it runs from `versions/next` under the `nextVersion`
 * of `ghost/MigratorConfig.mts`, so a release has to move the files into the
 * folder with exactly that name, or they run again. `nextVersion` has to be
 * computed from the package version in this same way.
 *
 * Examples:
 *   6.82.1-rc.0 → 6.83
 *   6.83.0-rc.0 → 6.83
 *   6.82.0      → 6.83
 *
 * @param packageVersion - the version in ghost/package.json before the release bumps it
 */
export function nextMigrationsVersion(packageVersion: string): string {
  const nextMinor = semver.inc(packageVersion, 'minor');
  if (!nextMinor) {
    throw new Error(`Invalid package version: ${packageVersion}`);
  }
  return `${semver.major(nextMinor)}.${semver.minor(nextMinor)}`;
}

/**
 * Finds the unreleased migrations in `versions/next` and the numbered folder a
 * release moves them into, without changing anything on disk. Throws when the
 * release cannot take them.
 *
 * @param options.versionsDir - the migrations `versions` directory
 * @param options.packageVersion - the version in ghost/package.json before the release bumps it
 * @param options.newVersion - the version being released
 * @returns the numbered folder and the files to move, or null when there is nothing to move
 */
export function planNextMigrations({
  versionsDir,
  packageVersion,
  newVersion,
}: NextMigrationsOptions): NextMigrations | null {
  const nextDir = path.join(versionsDir, NEXT_FOLDER);
  if (!fs.existsSync(nextDir)) {
    return null;
  }

  // knex-migrator skips dot files when it reads a version folder, so a
  // `.gitkeep` or `.DS_Store` is not a migration here either.
  const files = fs
    .readdirSync(nextDir)
    .filter((file) => !file.startsWith('.'))
    .toSorted();
  if (files.length === 0) {
    return null;
  }

  const folder = nextMigrationsVersion(packageVersion);

  // A prerelease leaves the package version in the minor it released, so the
  // next migration in versions/next would be recorded under the folder made here.
  if (semver.prerelease(newVersion)) {
    throw new Error(
      `versions/${NEXT_FOLDER} holds ${files.length} unreleased migration(s), which only a stable minor or major release can take. Cannot release ${newVersion}.`,
    );
  }

  // A patch release keeps the current minor, so Ghost would skip the numbered
  // folder as a future version.
  if (semver.lt(newVersion, `${folder}.0`)) {
    throw new Error(
      `versions/${NEXT_FOLDER} holds ${files.length} unreleased migration(s), which need version ${folder}.0 or later. Cannot release ${newVersion}.`,
    );
  }

  if (fs.existsSync(path.join(versionsDir, folder))) {
    throw new Error(
      `Found both versions/${NEXT_FOLDER} and versions/${folder}. Move the migrations in versions/${NEXT_FOLDER} into versions/${folder} before releasing.`,
    );
  }

  return { folder, files };
}

/**
 * Refuses the release when a migration in `versions/next` was added while the
 * package version named another folder than the planned one. Databases that
 * ran it then recorded it under that other version, and would run it again
 * from the planned folder. This happens when `ghost/package.json` is promoted
 * across a minor by hand, such as to `7.0.0-rc.0`, while `versions/next` holds
 * migrations.
 *
 * @param options.rootDir - the repository root
 * @param options.versionsDir - the migrations `versions` directory
 * @param options.packageFile - the path to ghost/package.json
 * @param options.planned - the result of planNextMigrations
 */
export function assertNextMigrationsFolderUnchanged({
  rootDir,
  versionsDir,
  packageFile,
  planned,
}: {
  rootDir: string;
  versionsDir: string;
  packageFile: string;
  planned: NextMigrations;
}): void {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: rootDir, encoding: 'utf8' }).trim();
  // Relative to the root, and with forward slashes, as git names paths.
  const gitPath = (file: string) => path.relative(rootDir, file).split(path.sep).join('/');

  const recordedElsewhere: string[] = [];
  for (const file of planned.files) {
    const filePath = gitPath(path.join(versionsDir, NEXT_FOLDER, file));
    // The newest commit that added the file. None for a file that is not committed.
    const commit = git('log', '-1', '--diff-filter=A', '--format=%H', '--', filePath);
    if (!commit) {
      continue;
    }
    const { version } = JSON.parse(git('show', `${commit}:${gitPath(packageFile)}`)) as {
      version: string;
    };
    const folder = nextMigrationsVersion(version);
    if (folder !== planned.folder) {
      recordedElsewhere.push(`${file} (versions/${folder}, added at ${version})`);
    }
  }

  if (recordedElsewhere.length > 0) {
    throw new Error(
      `The package version changed the folder for versions/${NEXT_FOLDER} to versions/${planned.folder} after these migrations were added: ${recordedElsewhere.join(', ')}. Databases recorded them under the folder named with each one. Move them into it by hand before releasing.`,
    );
  }
}

/**
 * Moves the unreleased migrations in `versions/next` into their numbered
 * version folder, so a release never ships a migration in `versions/next`.
 * Dot files such as `.gitkeep` stay, and keep the folder in place.
 *
 * @param options.versionsDir - the migrations `versions` directory
 * @param options.packageVersion - the version in ghost/package.json before the release bumps it
 * @param options.newVersion - the version being released
 * @returns the numbered folder and the moved files, or null when there was nothing to move
 */
export function moveNextMigrations(options: NextMigrationsOptions): NextMigrations | null {
  const planned = planNextMigrations(options);
  if (!planned) {
    return null;
  }

  const nextDir = path.join(options.versionsDir, NEXT_FOLDER);
  const targetDir = path.join(options.versionsDir, planned.folder);
  fs.mkdirSync(targetDir);
  for (const file of planned.files) {
    fs.renameSync(path.join(nextDir, file), path.join(targetDir, file));
  }
  if (fs.readdirSync(nextDir).length === 0) {
    fs.rmdirSync(nextDir);
  }
  return planned;
}

/**
 * Points files that name a moved migration by its path, such as a lint
 * allow-list or a test's import, at the numbered folder. Only paths of the
 * moved files change, so text that describes `versions/next` stays as it is.
 *
 * @param options.rootDir - the repository root
 * @param options.moved - the result of moveNextMigrations
 * @returns the files that changed, relative to the repository root
 */
export function updateMovedMigrationPaths({
  rootDir,
  moved,
}: {
  rootDir: string;
  moved: NextMigrations;
}): string[] {
  // Without the extension, because a TypeScript migration is also imported as `.js` or bare.
  const names = moved.files.map((file) => path.parse(file).name);
  const from = (name: string) => `versions/${NEXT_FOLDER}/${name}`;

  let listing: string;
  try {
    // --untracked, because the moved migrations are untracked until the
    // release commit stages them, and one can name another by its path.
    // The two --no flags override git config that breaks reading the list:
    // submodule.recurse rejects --untracked, and color.ui=always colours the names.
    listing = execFileSync(
      'git',
      [
        'grep',
        '--untracked',
        '--no-recurse-submodules',
        '--no-color',
        '-lIFz',
        ...names.flatMap((name) => ['-e', from(name)]),
      ],
      { cwd: rootDir, encoding: 'utf8' },
    );
  } catch (error) {
    // git grep exits with 1 when nothing matches
    if (error instanceof Error && 'status' in error && error.status === 1) {
      return [];
    }
    throw error;
  }

  const changed = listing.split('\0').filter(Boolean);
  for (const file of changed) {
    const filePath = path.join(rootDir, file);
    let content = fs.readFileSync(filePath, 'utf8');
    for (const name of names) {
      content = content.replaceAll(from(name), `versions/${moved.folder}/${name}`);
    }
    fs.writeFileSync(filePath, content);
  }
  return changed;
}
