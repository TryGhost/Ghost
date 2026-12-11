import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert';

import {
  checkInitScripts,
  checkNewMigrationPlacements,
  checkNextFolderCollision,
  nextMigrationsFolder,
  readMergedMigrations,
} from '../ci/check-migration-integrity.ts';
import { nextMigrationsVersion } from '../release/next-migrations.ts';

const INIT = 'ghost/core/server/data/migrations/init';

// `git diff --name-status -z` output.
function nameStatus(...entries: string[][]): string {
  return entries.map((fields) => fields.join('\0') + '\0').join('');
}

describe('checkInitScripts', () => {
  it('flags an added init script', () => {
    const error = checkInitScripts(nameStatus(['A', `${INIT}/3-backfill.ts`]));
    assert.match(error ?? '', /added ghost\/core\/server\/data\/migrations\/init\/3-backfill\.js/);
  });

  it('flags an added init script with a non-ASCII name', () => {
    const error = checkInitScripts(nameStatus(['A', `${INIT}/3-résumé.ts`]));
    assert.match(error ?? '', /added .*\/init\/3-résumé\.js/);
  });

  it('flags a deleted init script', () => {
    const error = checkInitScripts(nameStatus(['D', `${INIT}/2-create-fixtures.ts`]));
    assert.match(error ?? '', /removed .*\/init\/2-create-fixtures\.js/);
  });

  it('flags a rename to a new recorded name', () => {
    const error = checkInitScripts(
      nameStatus(['R100', `${INIT}/2-create-fixtures.ts`, `${INIT}/2-seed-fixtures.ts`]),
    );
    assert.match(error ?? '', /removed .*\/init\/2-create-fixtures\.js/);
    assert.match(error ?? '', /added .*\/init\/2-seed-fixtures\.js/);
  });

  it('flags an init script moved into a version folder', () => {
    const error = checkInitScripts(
      nameStatus([
        'R100',
        `${INIT}/2-create-fixtures.ts`,
        'ghost/core/server/data/migrations/versions/6.80/2-create-fixtures.ts',
      ]),
    );
    assert.match(error ?? '', /removed .*\/init\/2-create-fixtures\.js/);
  });

  it('passes a body edit', () => {
    assert.strictEqual(checkInitScripts(nameStatus(['M', `${INIT}/1-create-tables.ts`])), null);
  });

  it('passes a .js to .ts conversion, however git pairs the files', () => {
    assert.strictEqual(
      checkInitScripts(
        nameStatus(
          ['R085', `${INIT}/1-create-tables.js`, `${INIT}/2-create-fixtures.ts`],
          ['R090', `${INIT}/2-create-fixtures.js`, `${INIT}/1-create-tables.ts`],
        ),
      ),
      null,
    );
    assert.strictEqual(
      checkInitScripts(
        nameStatus(['D', `${INIT}/1-create-tables.js`], ['A', `${INIT}/1-create-tables.ts`]),
      ),
      null,
    );
  });

  it('ignores versioned migrations', () => {
    assert.strictEqual(
      checkInitScripts(nameStatus(['A', 'ghost/core/server/data/migrations/versions/6.80/x.ts'])),
      null,
    );
  });
});

describe('nextMigrationsFolder', () => {
  it('names the folder the release moves the migrations into', () => {
    for (const version of [
      '6.82.0',
      '6.82.1',
      '6.82.1-rc.0',
      '6.82.2-rc.3',
      '6.83.0-rc.0',
      '6.83.0-rc.12',
      '6.9.4-rc.0',
      '6.99.0',
      '7.0.0-rc.0',
      '7.0.0-alpha.1',
      '7.0.0',
      '10.0.1-rc.0',
    ]) {
      assert.strictEqual(nextMigrationsFolder(version), nextMigrationsVersion(version), version);
    }
  });

  it('throws for a version it cannot parse', () => {
    assert.throws(() => nextMigrationsFolder('6.82'), /Unable to parse version/);
  });
});

describe('checkNextFolderCollision', () => {
  it('passes migrations in next when their numbered folder does not exist', () => {
    assert.strictEqual(
      checkNextFolderCollision(['6.81', '6.82', 'next'], true, '6.82.1-rc.0'),
      null,
    );
  });

  it('passes the numbered folder while next holds no migrations', () => {
    assert.strictEqual(
      checkNextFolderCollision(['6.82', '6.83', 'next'], false, '6.83.0-rc.0'),
      null,
    );
  });

  it('flags migrations in next beside their numbered folder', () => {
    assert.match(
      checkNextFolderCollision(['6.82', '6.83', 'next'], true, '6.83.0-rc.0') ?? '',
      /both versions\/next and versions\/6\.83\.\nMove the migrations in versions\/6\.83 into versions\/next/,
    );
  });

  it('passes another numbered folder above the last release, as knex-migrator does', () => {
    // After a promotion by hand to 7.0.0-rc.0, earlier unreleased migrations are in 6.83.
    assert.strictEqual(
      checkNextFolderCollision(['6.82', '6.83', 'next'], true, '7.0.0-rc.0'),
      null,
    );
  });
});

describe('checkNewMigrationPlacements', () => {
  const VERSIONS = 'ghost/core/server/data/migrations/versions';
  const safe = { major: 6, minor: 82, raw: '6.82.1-rc.0', safe: '6.82' };
  const published = { major: 6, minor: 82, tag: 'v6.82.0' };
  const check = (...entries: string[][]) =>
    checkNewMigrationPlacements(safe, published, nameStatus(...entries));

  it('passes a new migration in next', () => {
    assert.strictEqual(check(['A', `${VERSIONS}/next/2026-01-01-00-00-00-add-column.ts`]), null);
  });

  it('flags a new migration in a released folder', () => {
    assert.match(
      check(['A', `${VERSIONS}/6.82/2026-01-01-00-00-00-add-column.ts`]) ?? '',
      /added outside versions\/next:\n {2}.*\/6\.82\/2026-01-01-00-00-00-add-column\.ts\n\n.*versions\/next/,
    );
  });

  it('flags a new migration in a numbered folder that is not released yet', () => {
    assert.match(
      check(['A', `${VERSIONS}/6.83/2026-01-01-00-00-00-add-column.ts`]) ?? '',
      /added outside versions\/next/,
    );
  });

  it('passes a migration moved from next into a folder that is not released yet', () => {
    assert.strictEqual(check(['R100', `${VERSIONS}/next/a.ts`, `${VERSIONS}/6.83/a.ts`]), null);
    assert.strictEqual(check(['D', `${VERSIONS}/next/a.ts`], ['A', `${VERSIONS}/6.83/a.ts`]), null);
  });

  it('flags a migration moved from next into a released folder', () => {
    assert.match(
      check(['R100', `${VERSIONS}/next/a.ts`, `${VERSIONS}/6.82/a.ts`]) ?? '',
      /moved from versions\/next into already-released version folders:\n {2}.*\/6\.82\/a\.ts\n\nLast published version is v6\.82\.0/,
    );
  });

  it('flags a new migration beside a different file that left next', () => {
    assert.match(
      check(['D', `${VERSIONS}/next/a.ts`], ['A', `${VERSIONS}/6.83/b.ts`]) ?? '',
      /added outside versions\/next/,
    );
  });

  it('flags a new migration in a folder that is not named major.minor', () => {
    for (const folder of ['6.83.0', '7', '6.83-members', 'nextt']) {
      assert.match(
        check(['A', `${VERSIONS}/${folder}/a.ts`]) ?? '',
        /added outside versions\/next/,
        folder,
      );
    }
    assert.match(check(['A', `${VERSIONS}/a.ts`]) ?? '', /added outside versions\/next/);
    assert.match(
      check(['R100', `${VERSIONS}/next/a.ts`, `${VERSIONS}/6.83.0/a.ts`]) ?? '',
      /added outside versions\/next/,
    );
  });

  it('passes a dot file beside the version folders', () => {
    assert.strictEqual(check(['A', `${VERSIONS}/.gitkeep`]), null);
    assert.strictEqual(check(['A', `${VERSIONS}/next/.gitkeep`]), null);
  });

  it('passes a migration moved from a numbered folder into next', () => {
    assert.strictEqual(check(['R100', `${VERSIONS}/6.83/a.ts`, `${VERSIONS}/next/a.ts`]), null);
  });

  it('passes a .js to .ts conversion in a released folder', () => {
    assert.strictEqual(check(['D', `${VERSIONS}/6.80/a.js`], ['A', `${VERSIONS}/6.80/a.ts`]), null);
  });

  it('falls back to the package version when no tag resolves', () => {
    const moved = nameStatus(['R100', `${VERSIONS}/next/a.ts`, `${VERSIONS}/6.81/a.ts`]);
    assert.match(
      checkNewMigrationPlacements(safe, null, moved) ?? '',
      /every folder below 6\.82\/ is already released/,
    );
    assert.strictEqual(
      checkNewMigrationPlacements(
        safe,
        null,
        nameStatus(['R100', `${VERSIONS}/next/a.ts`, `${VERSIONS}/6.82/a.ts`]),
      ),
      null,
    );
  });
});

describe('readMergedMigrations', () => {
  const VERSIONS = 'ghost/core/server/data/migrations/versions';

  // A repository with a base branch and a pull request branch that left it at the first commit.
  function withRepository(
    run: (repo: {
      git: (...args: string[]) => string;
      write: (file: string, content: string) => void;
      commit: (message: string) => string;
    }) => void,
  ) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'merged-migrations-'));
    try {
      const git = (...args: string[]) =>
        execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
      const write = (file: string, content: string) => {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), content);
      };
      const commit = (message: string) => {
        git('add', '-A');
        // So the commit does not depend on the git setup of whoever runs the test.
        git(
          ...['-c', 'user.name=Test', '-c', 'user.email=test@example.com'],
          ...['-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', message],
        );
        return git('rev-parse', 'HEAD');
      };
      git('init', '--quiet', '--initial-branch=main');
      write('ghost/package.json', JSON.stringify({ version: '6.82.1-rc.0' }, null, 2) + '\n');
      write(`${VERSIONS}/6.82/a.ts`, '');
      write(`${VERSIONS}/next/.gitkeep`, '');
      commit('base');
      git('checkout', '--quiet', '-b', 'pr');
      run({ git, write, commit });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  it('sees a numbered folder that reached the base branch after the pull request branched off', () => {
    withRepository(({ git, write, commit }) => {
      write(`${VERSIONS}/next/c.ts`, '');
      const head = commit('migration in next');

      git('checkout', '--quiet', 'main');
      write('ghost/package.json', JSON.stringify({ version: '6.83.0-rc.0' }, null, 2) + '\n');
      write(`${VERSIONS}/6.83/b.ts`, '');
      const base = commit('migration in a numbered folder');

      const merged = readMergedMigrations(base, head, git('rev-parse', '--show-toplevel'));
      assert.deepStrictEqual(merged, {
        versionFolders: ['6.82', '6.83', 'next'],
        nextHasMigrations: true,
        packageVersion: '6.83.0-rc.0',
      });
      assert.match(
        checkNextFolderCollision(
          merged.versionFolders,
          merged.nextHasMigrations,
          merged.packageVersion,
        ) ?? '',
        /both versions\/next and versions\/6\.83/,
      );
    });
  });

  it('follows a release on the base branch that moved the migrations out of next', () => {
    withRepository(({ git, write, commit }) => {
      write(`${VERSIONS}/next/c.ts`, '');
      const head = commit('migration in next');

      git('checkout', '--quiet', 'main');
      write('ghost/package.json', JSON.stringify({ version: '6.83.1-rc.0' }, null, 2) + '\n');
      write(`${VERSIONS}/6.83/b.ts`, '');
      const base = commit('release');

      const merged = readMergedMigrations(base, head, git('rev-parse', '--show-toplevel'));
      assert.strictEqual(merged?.packageVersion, '6.83.1-rc.0');
      assert.strictEqual(
        merged &&
          checkNextFolderCollision(
            merged.versionFolders,
            merged.nextHasMigrations,
            merged.packageVersion,
          ),
        null,
      );
    });
  });

  it('returns null when the two do not merge cleanly', () => {
    withRepository(({ git, write, commit }) => {
      write('ghost/package.json', JSON.stringify({ version: '6.83.0-rc.0' }, null, 2) + '\n');
      const head = commit('one version');

      git('checkout', '--quiet', 'main');
      write('ghost/package.json', JSON.stringify({ version: '6.82.2-rc.0' }, null, 2) + '\n');
      const base = commit('another version');

      assert.strictEqual(
        readMergedMigrations(base, head, git('rev-parse', '--show-toplevel')),
        null,
      );
    });
  });

  it('throws when git cannot merge the two at all', () => {
    withRepository(({ git, write, commit }) => {
      write(`${VERSIONS}/next/c.ts`, '');
      const head = commit('migration in next');

      assert.throws(
        () => readMergedMigrations('no-such-commit', head, git('rev-parse', '--show-toplevel')),
        /Failed to run "git merge-tree/,
      );
    });
  });
});
