import assert from 'node:assert/strict';
import type { Knex } from 'knex';
import * as commands from '../../../core/server/data/schema/commands';
import type { DateTimeColumn, IntegerColumn } from '../../../core/server/data/schema/types';

const testUtils = require('../../utils');
const { knex }: { knex: Knex } = require('../../../core/server/data/db');

const TABLE = 'test_column_defaults';
const id = { type: 'integer', nullable: false } satisfies IntegerColumn;
const createdAt = {
  type: 'dateTime',
  nullable: false,
  defaultExpression: 'utc_timestamp',
} satisfies DateTimeColumn;

const AT = new Date('2026-11-24T10:00:00Z');

/**
 * Runs `write` on a connection whose clock reads `AT`, in a time zone five hours ahead of UTC
 * as a site database's own time zone may be, then sets the connection back.
 */
async function writeAt(write: (trx: Knex.Transaction) => Promise<unknown>) {
  await knex.transaction(async (trx) => {
    await trx.raw("SET time_zone = '+05:00', timestamp = ?", [AT.getTime() / 1000]);
    try {
      await write(trx);
    } finally {
      await trx.raw('SET time_zone = DEFAULT, timestamp = DEFAULT');
    }
  });
}

describe('A column default expression on MySQL', function () {
  beforeAll(async function () {
    await testUtils.startGhost();
  });

  beforeEach(async function () {
    await knex.schema.dropTableIfExists(TABLE);
  });

  afterAll(async function () {
    await knex.schema.dropTableIfExists(TABLE);
  });

  // Ghost reads every datetime as UTC and doesn't set the connection's time zone.
  it("fills in the time a row is added, in UTC whatever the connection's time zone", async function () {
    await commands.createTable(TABLE, knex, { id, created_at: createdAt });

    await writeAt((trx) => trx(TABLE).insert({ id: 1 }));

    const row: { created_at: Date } = await knex(TABLE).where({ id: 1 }).first('created_at');
    assert.equal(row.created_at.toISOString(), '2026-11-24T10:00:00.000Z');
  });
});
