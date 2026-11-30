import logging from '@tryghost/logging';
import { defaultExpressionOn } from '../../../schema/lib/column-defaults';
import { createNonTransactionalMigration } from '../../utils';

// A segment's `created_at` and `updated_at` default to the time the segment is added, so a segment
// added by anything, a migration or a raw query included, gets its times. Running it again sets
// the same defaults.

export default createNonTransactionalMigration(
  async function up(knex) {
    logging.info(
      'Making segments.created_at and updated_at default to the time a segment is added',
    );
    const utcTimestamp = defaultExpressionOn(knex, 'utc_timestamp');
    await knex.schema.alterTable('segments', (table) => {
      table.dateTime('created_at').notNullable().defaultTo(utcTimestamp).alter();
      table.dateTime('updated_at').notNullable().defaultTo(utcTimestamp).alter();
    });
  },
  async function down(knex) {
    logging.info('Removing the defaults of segments.created_at and updated_at');
    await knex.schema.alterTable('segments', (table) => {
      table.dateTime('created_at').notNullable().alter();
      table.dateTime('updated_at').notNullable().alter();
    });
  },
);
