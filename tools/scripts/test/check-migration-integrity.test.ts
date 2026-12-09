import { describe, it } from 'node:test';
import assert from 'node:assert';

import {
  checkInitScripts,
  checkNextFolderCollision,
  nextMigrationsFolder,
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
