import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  assertNextMigrationsFolderUnchanged,
  moveNextMigrations,
  nextMigrationsVersion,
  planNextMigrations,
  updateMovedMigrationPaths,
} from '../release/next-migrations.ts';

describe('nextMigrationsVersion', () => {
  it('is the minor that a minor release would cut', () => {
    assert.equal(nextMigrationsVersion('6.82.1-rc.0'), '6.83');
    assert.equal(nextMigrationsVersion('6.83.0-rc.0'), '6.83');
    assert.equal(nextMigrationsVersion('6.82.0'), '6.83');
    assert.equal(nextMigrationsVersion('6.9.3-rc.0'), '6.10');
  });

  it('rejects an invalid version', () => {
    assert.throws(() => nextMigrationsVersion('not-a-version'), /Invalid package version/);
  });
});

describe('moveNextMigrations', () => {
  let versionsDir: string;

  const addMigration = (folder: string, file: string) => {
    fs.mkdirSync(path.join(versionsDir, folder), { recursive: true });
    fs.writeFileSync(path.join(versionsDir, folder, file), '');
  };
  const folders = () => fs.readdirSync(versionsDir).toSorted();

  beforeEach(() => {
    versionsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghost-next-migrations-'));
    addMigration('6.82', '2026-01-01-00-00-00-released.ts');
  });

  afterEach(() => {
    fs.rmSync(versionsDir, { recursive: true, force: true });
  });

  it('does nothing without a next folder', () => {
    const moved = moveNextMigrations({
      versionsDir,
      packageVersion: '6.82.1-rc.0',
      newVersion: '6.82.1',
    });

    assert.equal(moved, null);
    assert.deepEqual(folders(), ['6.82']);
  });

  it('leaves a next folder that holds only dot files as it is', () => {
    addMigration('next', '.gitkeep');

    const moved = moveNextMigrations({
      versionsDir,
      packageVersion: '6.82.1-rc.0',
      newVersion: '6.82.1',
    });

    assert.equal(moved, null);
    assert.deepEqual(folders(), ['6.82', 'next']);
    assert.deepEqual(fs.readdirSync(path.join(versionsDir, 'next')), ['.gitkeep']);
  });

  it('moves the migrations and keeps the dot files in next', () => {
    addMigration('next', '.gitkeep');
    addMigration('next', '2026-01-02-00-00-00-first.ts');

    const moved = moveNextMigrations({
      versionsDir,
      packageVersion: '6.82.1-rc.0',
      newVersion: '6.83.0',
    });

    assert.deepEqual(moved, { folder: '6.83', files: ['2026-01-02-00-00-00-first.ts'] });
    assert.deepEqual(folders(), ['6.82', '6.83', 'next']);
    assert.deepEqual(fs.readdirSync(path.join(versionsDir, '6.83')), moved.files);
    assert.deepEqual(fs.readdirSync(path.join(versionsDir, 'next')), ['.gitkeep']);
  });

  it('moves the migrations into the next minor folder on a minor release', () => {
    addMigration('next', '2026-01-03-00-00-00-second.ts');
    addMigration('next', '2026-01-02-00-00-00-first.ts');

    const moved = moveNextMigrations({
      versionsDir,
      packageVersion: '6.82.1-rc.0',
      newVersion: '6.83.0',
    });

    assert.deepEqual(moved, {
      folder: '6.83',
      files: ['2026-01-02-00-00-00-first.ts', '2026-01-03-00-00-00-second.ts'],
    });
    assert.deepEqual(folders(), ['6.82', '6.83']);
    assert.deepEqual(fs.readdirSync(path.join(versionsDir, '6.83')).toSorted(), moved.files);
  });

  it('moves the migrations into the next minor folder on a major release', () => {
    addMigration('next', '2026-01-02-00-00-00-first.ts');

    const moved = moveNextMigrations({
      versionsDir,
      packageVersion: '6.82.1-rc.0',
      newVersion: '7.0.0',
    });

    assert.equal(moved?.folder, '6.83');
    assert.deepEqual(folders(), ['6.82', '6.83']);
  });

  it('refuses a patch release while next holds migrations', () => {
    addMigration('next', '2026-01-02-00-00-00-first.ts');

    assert.throws(
      () =>
        moveNextMigrations({ versionsDir, packageVersion: '6.82.1-rc.0', newVersion: '6.82.1' }),
      /need version 6\.83\.0 or later\. Cannot release 6\.82\.1/,
    );
    assert.deepEqual(folders(), ['6.82', 'next']);
  });

  it('refuses a prerelease while next holds migrations', () => {
    addMigration('next', '2026-01-02-00-00-00-first.ts');

    assert.throws(
      () =>
        moveNextMigrations({
          versionsDir,
          packageVersion: '6.83.0-rc.0',
          newVersion: '6.83.0-rc.1',
        }),
      /only a stable minor or major release can take\. Cannot release 6\.83\.0-rc\.1/,
    );
    assert.deepEqual(folders(), ['6.82', 'next']);
  });

  it('plans the move without touching the folders', () => {
    addMigration('next', '2026-01-02-00-00-00-first.ts');

    const planned = planNextMigrations({
      versionsDir,
      packageVersion: '6.82.1-rc.0',
      newVersion: '6.83.0',
    });

    assert.deepEqual(planned, { folder: '6.83', files: ['2026-01-02-00-00-00-first.ts'] });
    assert.deepEqual(folders(), ['6.82', 'next']);
  });

  it('refuses when the numbered folder already exists', () => {
    addMigration('next', '2026-01-02-00-00-00-first.ts');
    addMigration('6.83', '2026-01-01-12-00-00-other.ts');

    assert.throws(
      () =>
        moveNextMigrations({ versionsDir, packageVersion: '6.83.0-rc.0', newVersion: '6.83.0' }),
      /Found both versions\/next and versions\/6\.83/,
    );
    assert.deepEqual(folders(), ['6.82', '6.83', 'next']);
  });
});

describe('assertNextMigrationsFolderUnchanged', () => {
  let rootDir: string;
  let versionsDir: string;
  let packageFile: string;

  const git = (...args: string[]) => execFileSync('git', args, { cwd: rootDir });
  const commit = (message: string) => {
    git('add', '-A');
    // Set here, so the commit does not depend on the identity or signing of whoever runs the test.
    git(
      ...['-c', 'user.name=Test', '-c', 'user.email=test@example.com'],
      ...['-c', 'commit.gpgsign=false', 'commit', '-qm', message],
    );
  };
  const setVersion = (version: string) =>
    fs.writeFileSync(packageFile, JSON.stringify({ version }));
  const addMigration = (file: string) => {
    fs.mkdirSync(path.join(versionsDir, 'next'), { recursive: true });
    fs.writeFileSync(path.join(versionsDir, 'next', file), '');
  };
  const check = (planned: { folder: string; files: string[] }) =>
    assertNextMigrationsFolderUnchanged({ rootDir, versionsDir, packageFile, planned });

  beforeEach(() => {
    // realpath, because the macOS temp directory is a symlink and git resolves it.
    rootDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ghost-next-folder-')));
    versionsDir = path.join(rootDir, 'migrations/versions');
    packageFile = path.join(rootDir, 'ghost/package.json');
    fs.mkdirSync(path.dirname(packageFile));
    git('init', '--quiet');
    setVersion('6.82.1-rc.0');
    commit('start');
  });

  afterEach(() => {
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  it('accepts migrations added while the package version named the planned folder', () => {
    addMigration('2026-01-02-00-00-00-first.ts');
    commit('migration');
    // A promotion within the same minor, as `gx generate migration` made it.
    setVersion('6.83.0-rc.0');
    commit('promote');

    check({ folder: '6.83', files: ['2026-01-02-00-00-00-first.ts'] });
  });

  it('accepts migrations added after a promotion to the next major', () => {
    setVersion('7.0.0-rc.0');
    commit('promote');
    addMigration('2026-01-02-00-00-00-first.ts');
    commit('migration');

    check({ folder: '7.0', files: ['2026-01-02-00-00-00-first.ts'] });
  });

  it('refuses migrations added before a promotion to the next major', () => {
    addMigration('2026-01-02-00-00-00-first.ts');
    commit('migration');
    setVersion('7.0.0-rc.0');
    commit('promote');
    addMigration('2026-01-03-00-00-00-second.ts');
    commit('second migration');

    assert.throws(
      () =>
        check({
          folder: '7.0',
          files: ['2026-01-02-00-00-00-first.ts', '2026-01-03-00-00-00-second.ts'],
        }),
      /to versions\/7\.0 after these migrations were added: 2026-01-02-00-00-00-first\.ts \(versions\/6\.83, added at 6\.82\.1-rc\.0\)\. /,
    );
  });

  it('skips a migration that is not committed', () => {
    addMigration('2026-01-02-00-00-00-first.ts');

    check({ folder: '7.0', files: ['2026-01-02-00-00-00-first.ts'] });
  });
});

describe('updateMovedMigrationPaths', () => {
  let rootDir: string;

  const write = (file: string, content: string) => {
    fs.mkdirSync(path.dirname(path.join(rootDir, file)), { recursive: true });
    fs.writeFileSync(path.join(rootDir, file), content);
  };
  const read = (file: string) => fs.readFileSync(path.join(rootDir, file), 'utf8');
  const moved = { folder: '6.83', files: ['2026-01-02-00-00-00-first.ts'] };

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghost-next-migration-paths-'));
    execFileSync('git', ['init', '--quiet'], { cwd: rootDir });
  });

  afterEach(() => {
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  it('points paths of the moved migrations at the numbered folder', () => {
    write('lint.cjs', "core('migrations/versions/next/2026-01-02-00-00-00-first.ts'),\n");
    write('test/a.test.js', "require('../migrations/versions/next/2026-01-02-00-00-00-first');\n");
    execFileSync('git', ['add', '-A'], { cwd: rootDir });

    const changed = updateMovedMigrationPaths({ rootDir, moved });

    assert.deepEqual(changed.toSorted(), ['lint.cjs', 'test/a.test.js']);
    assert.equal(
      read('lint.cjs'),
      "core('migrations/versions/6.83/2026-01-02-00-00-00-first.ts'),\n",
    );
    assert.equal(
      read('test/a.test.js'),
      "require('../migrations/versions/6.83/2026-01-02-00-00-00-first');\n",
    );
  });

  it('updates a moved migration that names another by its path', () => {
    write('versions/next/2026-01-02-00-00-00-first.ts', '');
    write('versions/next/2026-01-03-00-00-00-second.ts', '');
    execFileSync('git', ['add', '-A'], { cwd: rootDir });
    // As the release leaves them: moved, and not staged yet.
    fs.rmSync(path.join(rootDir, 'versions/next'), { recursive: true });
    write('versions/6.83/2026-01-02-00-00-00-first.ts', '');
    write(
      'versions/6.83/2026-01-03-00-00-00-second.ts',
      '// Follows versions/next/2026-01-02-00-00-00-first.ts\n',
    );

    const changed = updateMovedMigrationPaths({ rootDir, moved });

    assert.deepEqual(changed, ['versions/6.83/2026-01-03-00-00-00-second.ts']);
    assert.equal(
      read('versions/6.83/2026-01-03-00-00-00-second.ts'),
      '// Follows versions/6.83/2026-01-02-00-00-00-first.ts\n',
    );
  });

  it('reads the file list under git config that changes git grep', () => {
    write('lint.cjs', "core('migrations/versions/next/2026-01-02-00-00-00-first.ts'),\n");
    execFileSync('git', ['add', '-A'], { cwd: rootDir });
    execFileSync('git', ['config', 'submodule.recurse', 'true'], { cwd: rootDir });
    execFileSync('git', ['config', 'color.ui', 'always'], { cwd: rootDir });

    assert.deepEqual(updateMovedMigrationPaths({ rootDir, moved }), ['lint.cjs']);
  });

  it('leaves other mentions of versions/next alone', () => {
    const docs = 'New migrations go into versions/next/.\nSee versions/next/2026-01-09-other.ts\n';
    write('docs.md', docs);
    execFileSync('git', ['add', '-A'], { cwd: rootDir });

    assert.deepEqual(updateMovedMigrationPaths({ rootDir, moved }), []);
    assert.equal(read('docs.md'), docs);
  });
});
