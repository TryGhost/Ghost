import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Galera-based servers such as Percona XtraDB Cluster reject LOCK=NONE on every
// in-place ALTER TABLE, so a migration that names it stops Ghost from booting
// there. Without a LOCK clause MySQL takes the weakest lock the operation allows.
// The comma is what makes it a clause of a statement, not a mention in a comment.
const FORCED_LOCK_NONE_PATTERN = /,\s*LOCK\s*=?\s*NONE\b/i;

describe('Migration lock clauses', function () {
  it('do not force LOCK=NONE', function () {
    const migrationsDir = path.join(
      __dirname,
      '../../../../../core/server/data/migrations/versions',
    );

    const offenders = fs
      .readdirSync(migrationsDir)
      // `next` holds the migrations that the next release moves into a numbered folder.
      .filter((folder) => /^\d+\.\d+$/.test(folder) || folder === 'next')
      .flatMap((folder) =>
        fs
          .readdirSync(path.join(migrationsDir, folder))
          .filter((file) => file.endsWith('.js') || file.endsWith('.ts'))
          .filter((file) =>
            FORCED_LOCK_NONE_PATTERN.test(
              fs.readFileSync(path.join(migrationsDir, folder, file), 'utf8'),
            ),
          )
          .map((file) => `${folder}/${file}`),
      );

    assert.deepEqual(
      offenders,
      [],
      'Leave the LOCK clause out of ALTER TABLE statements. ' +
        'Percona XtraDB Cluster and other Galera-based servers reject LOCK=NONE.',
    );
  });
});
