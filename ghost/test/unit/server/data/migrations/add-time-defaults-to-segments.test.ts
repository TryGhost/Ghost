import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import createKnex, { type Knex } from 'knex';
import { toDatabaseDate } from '../../../../../core/server/lib/db-types/date';

// The migration suites run against MySQL. This covers SQLite, where knex rebuilds the table to
// change a column's default.

const VERSIONS = path.join(__dirname, '../../../../../core/server/data/migrations/versions');

function loadMigration(slug: string) {
  const [file] = fs
    .readdirSync(VERSIONS)
    .flatMap((version) =>
      fs
        .readdirSync(path.join(VERSIONS, version))
        .map((name) => path.join(VERSIONS, version, name)),
    )
    .filter((candidate) => candidate.endsWith(`-${slug}.ts`));
  assert.ok(file, `finds the ${slug} migration`);
  return require(file).default;
}

const migration = loadMigration('add-time-defaults-to-segments');

describe('Migration on SQLite: add time defaults to segments', function () {
  let knex: Knex;

  const up = () => migration.up({ connection: knex });

  const times = (): Promise<{ id: string; created_at: string; updated_at: string }[]> =>
    knex('segments').orderBy('id').select('id', 'created_at', 'updated_at');

  beforeEach(async function () {
    knex = createKnex({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    });
    await knex.schema.createTable('segments', (table) => {
      table.string('id', 24).notNullable().primary();
      table.string('name', 191).notNullable().unique();
      table.dateTime('created_at').notNullable();
      table.dateTime('updated_at').notNullable();
    });
    await knex('segments').insert({
      id: 'a',
      name: 'Added before',
      created_at: '2026-01-01 00:00:00',
      updated_at: '2026-01-02 00:00:00',
    });
  });

  afterEach(async function () {
    await knex.destroy();
  });

  it('gives a segment added without its times the time it is added, and keeps the times segments have', async function () {
    await up();
    await up();

    const before = toDatabaseDate(new Date());
    await knex('segments').insert({ id: 'b', name: 'Added after' });
    const after = toDatabaseDate(new Date());

    const [kept, added] = await times();
    assert.deepEqual(kept, {
      id: 'a',
      created_at: '2026-01-01 00:00:00',
      updated_at: '2026-01-02 00:00:00',
    });
    assert.ok(added, 'adds the segment');
    assert.equal(added.updated_at, added.created_at);
    assert.ok(
      before <= added.created_at && added.created_at <= after,
      `${added.created_at} is between ${before} and ${after}`,
    );
  });
});
