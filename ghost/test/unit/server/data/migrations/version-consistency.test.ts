import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import semver from 'semver';

describe('Migration version consistency', function () {
  it('all migration folders should be runnable at current package.json version', function () {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(__dirname, '../../../../../package.json'), 'utf8'),
    );
    const safeVersion = pkg.version.match(/^(\d+\.)?(\d+)/)[0];

    const migrationsDir = path.join(
      __dirname,
      '../../../../../core/server/data/migrations/versions',
    );

    const folders = fs
      .readdirSync(migrationsDir)
      .filter((f) => fs.statSync(path.join(migrationsDir, f)).isDirectory())
      .filter((f) => /^\d+\.\d+$/.test(f));

    const orphaned = folders.filter((folder) => {
      // Same comparison knex-migrator uses: folder > currentVersion
      return semver.gt(semver.coerce(folder)!, semver.coerce(safeVersion)!);
    });

    assert.equal(
      orphaned.length,
      0,
      `Migration folders exceed package.json version (${pkg.version}, safe: ${safeVersion}): ` +
        `${orphaned.join(', ')}\n` +
        `Unreleased migrations belong in versions/next. ` +
        `Move the migrations in these folders there and delete the folders.`,
    );
  });
});
