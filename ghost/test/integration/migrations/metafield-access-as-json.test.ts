import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ObjectID from 'bson-objectid';

const testUtils = require('../../utils');
const db = require('../../../core/server/data/db');

const VERSIONS = path.join(__dirname, '../../../core/server/data/migrations/versions');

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

const migration = loadMigration('store-metafield-access-as-json');
const run = (step: 'up' | 'down') => migration[step]({ connection: db.knex });

const insert = (key: string, memberAccess: string) =>
  db.knex('members_metafields').insert({
    id: ObjectID().toHexString(),
    namespace: 'custom',
    key,
    name: key,
    type: 'short_text',
    member_access: memberAccess,
    created_at: new Date(),
  });

const stored = async (column: 'access' | 'member_access') =>
  (await db.knex('members_metafields').select('key', column).orderBy('key')).map(
    (row: Record<string, string | null>) => [row.key, row[column]],
  );

describe('Migrations: metafield access as JSON', function () {
  beforeAll(testUtils.teardownDb);
  beforeAll(testUtils.setup());

  beforeEach(async function () {
    await db.knex('members_metafields').del();
    await run('down');
  });

  afterAll(async function () {
    await db.knex('members_metafields').del();
    await run('up');
  });

  it("stores each field's member access as the bindings that give members that level", async function () {
    await insert('closed', 'none');
    await insert('readable', 'read');
    await insert('writable', 'write');

    await run('up');
    await run('up');

    assert.deepEqual(await stored('access'), [
      ['closed', '[]'],
      ['readable', '[{"holds":"member_metafield:read","level":"read"}]'],
      ['writable', '[{"holds":"member_metafield:edit","level":"write"}]'],
    ]);
  });

  it("brings each field's member access back when rolled back", async function () {
    await insert('closed', 'none');
    await insert('readable', 'read');
    await insert('writable', 'write');
    await run('up');

    await run('down');

    assert.deepEqual(await stored('member_access'), [
      ['closed', 'none'],
      ['readable', 'read'],
      ['writable', 'write'],
    ]);
  });
});
