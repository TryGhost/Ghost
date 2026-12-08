import type { SchemaTable } from '../../lib/db-types/tables';

declare module 'knex/types/tables' {
  interface Tables {
    posts_segments: SchemaTable<'posts_segments', { update: never }>;
  }
}
