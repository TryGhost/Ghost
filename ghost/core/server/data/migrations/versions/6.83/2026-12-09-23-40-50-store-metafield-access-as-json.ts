import logging from '@tryghost/logging';
import type { Knex } from 'knex';
import {
  combineNonTransactionalMigrations,
  createAddColumnMigration,
  createDropColumnMigration,
  createNonTransactionalMigration,
} from '../../utils';

const FIELDS: string = 'members_metafields';

const BINDINGS: Record<string, string> = {
  none: JSON.stringify([]),
  read: JSON.stringify([{ holds: 'member_metafield:read', level: 'read' }]),
  write: JSON.stringify([{ holds: 'member_metafield:edit', level: 'write' }]),
};

type Row = { id: string; member_access: string; access: string | null };

async function storeMemberAccessAsBindings(knex: Knex) {
  if (!(await knex.schema.hasColumn(FIELDS, 'member_access'))) {
    logging.warn(`Skipping storing member access as bindings - ${FIELDS} has no member_access`);
    return;
  }
  /* eslint-disable no-restricted-syntax */
  for (const [level, bindings] of Object.entries(BINDINGS)) {
    const updated = await knex<Row>(FIELDS)
      .where({ member_access: level })
      .whereNull('access')
      .update({ access: bindings });
    logging.info(`Stored member access "${level}" as bindings for ${updated} ${FIELDS} rows`);
  }
  /* eslint-enable no-restricted-syntax */
}

async function restoreMemberAccess(knex: Knex) {
  if (!(await knex.schema.hasColumn(FIELDS, 'access'))) {
    logging.warn(`Skipping restoring member access - ${FIELDS} has no access`);
    return;
  }
  /* eslint-disable no-restricted-syntax */
  for (const [level, bindings] of Object.entries(BINDINGS)) {
    const restored = await knex<Row>(FIELDS)
      .where({ access: bindings })
      .update({ member_access: level });
    logging.info(`Restored member access "${level}" for ${restored} ${FIELDS} rows`);
  }
  /* eslint-enable no-restricted-syntax */
}

export default combineNonTransactionalMigrations(
  createAddColumnMigration(FIELDS, 'access', {
    type: 'text',
    maxlength: 65535,
    nullable: true,
  }),
  createNonTransactionalMigration(storeMemberAccessAsBindings, restoreMemberAccess),
  createDropColumnMigration(FIELDS, 'member_access', {
    type: 'string',
    maxlength: 50,
    nullable: false,
    defaultTo: 'none',
    validations: { isIn: [['none', 'read', 'write']] },
  }),
);
