import type { Knex } from 'knex';

/**
 * How many transactions are waiting for a lock on `table` in this database, or for the lock on
 * its row with primary key `id` when one is given. MySQL only.
 */
export async function transactionsWaitingOn(
  knex: Knex,
  table: string,
  id?: string,
): Promise<number> {
  const [rows] = await knex.raw(
    `
    SELECT COUNT(DISTINCT waits.REQUESTING_ENGINE_TRANSACTION_ID) AS waiting
    FROM performance_schema.data_lock_waits AS waits
    JOIN performance_schema.data_locks AS requested
      ON requested.ENGINE_LOCK_ID = waits.REQUESTING_ENGINE_LOCK_ID
    WHERE requested.OBJECT_SCHEMA = DATABASE()
      AND requested.OBJECT_NAME = ?
      AND (? IS NULL OR (requested.INDEX_NAME = 'PRIMARY' AND requested.LOCK_DATA = QUOTE(?)))
  `,
    [table, id ?? null, id ?? null],
  );
  return Number(rows[0].waiting);
}
