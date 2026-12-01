import { z } from 'zod';
import { DbDate } from '../../lib/db-types/date';
import type { SchemaTable } from '../../lib/db-types/tables';
import type { WrittenThroughHandle } from '../../lib/write-handle';

export const DbGiftLink = z.object({
  token: z.string(),
  post_id: z.string(),
  created_at: DbDate,
  updated_at: DbDate.nullable(),
});

// Both tables are only written through a write handle, so a write to them is always part of a
// command's transaction.
declare module 'knex/types/tables' {
  interface Tables {
    gift_links: WrittenThroughHandle<SchemaTable<'gift_links'>>;
    // The association carries no domain object, so nothing parses its rows.
    post_gift_links: WrittenThroughHandle<SchemaTable<'post_gift_links'>>;
  }
}
