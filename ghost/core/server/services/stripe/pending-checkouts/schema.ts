import type { SchemaTable } from '../../../lib/db-types/tables';

declare module 'knex/types/tables' {
  interface Tables {
    pending_checkouts: SchemaTable<'pending_checkouts', { update: never }>;
  }
}
