import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const testUtils = require('../../utils');
const db = require('../../../core/server/data/db');

const VERSIONS = path.join(__dirname, '../../../core/server/data/migrations/versions');
const TABLE = 'members_payment_events';
const COLUMN = 'stripe_invoice_id';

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

const addColumn = loadMigration('add-stripe-invoice-id-to-members-payment-events');
const addIndex = loadMigration('add-unique-index-to-members-payment-events-stripe-invoice-id');

const run = (migration: typeof addColumn, step: 'up' | 'down') =>
  migration[step]({ connection: db.knex });

async function migrate() {
  await run(addColumn, 'up');
  await run(addIndex, 'up');
}

async function rollBack() {
  await run(addIndex, 'down');
  await run(addColumn, 'down');
}

/** How many unique indexes there are over the invoice ID. */
async function uniqueIndexes(): Promise<number> {
  const [indexes]: [{ Column_name: string; Non_unique: number }[]] = await db.knex.raw(
    'SHOW INDEX FROM ??',
    [TABLE],
  );
  return indexes.filter((index) => index.Column_name === COLUMN && index.Non_unique === 0).length;
}

describe('Migrations: payment invoice ID', function () {
  beforeAll(testUtils.teardownDb);
  beforeAll(testUtils.setup());

  // Each test starts from the table as it was before payments kept their invoice.
  beforeEach(rollBack);
  afterAll(migrate);

  it('adds the column with one unique index, also when it runs again', async function () {
    await migrate();
    await migrate();

    assert.equal(await db.knex.schema.hasColumn(TABLE, COLUMN), true);
    assert.equal(await uniqueIndexes(), 1);
  });

  it('adds the unique index when an interrupted upgrade left the column without it', async function () {
    await run(addColumn, 'up');
    assert.equal(await uniqueIndexes(), 0);

    await migrate();

    assert.equal(await uniqueIndexes(), 1);
  });

  it('removes the column and its index when rolled back', async function () {
    await migrate();

    await rollBack();

    assert.equal(await db.knex.schema.hasColumn(TABLE, COLUMN), false);
    assert.equal(await uniqueIndexes(), 0);
  });
});
