import type { TableName } from '../../../data/schema/schema';

/**
 * A kind of thing that holds metafields, such as members or posts, and the tables its fields and
 * values are kept in. Each resource has tables of its own rather than sharing one, so a value can
 * reference its member or post with a real foreign key. Every read and write here is handed the
 * resource it is for, and nothing else names a resource's tables.
 */
export interface MetafieldResource {
  /** The resource's name, as its tables and routes are named. */
  name: string;
  /** Each named as `schema.ts` defines it, so what the schema says of a table can be read. */
  tables: {
    /** The fields defined on this resource. */
    fields: TableName;
    /** What each member or post holds for each field: a row per part of a value. */
    values: TableName;
    /** Which field each port another domain declares writes into. */
    bindings: TableName;
  };
  /** The column of the values that holds the id of the member or post. */
  idColumn: string;
  /**
   * Whether each definition stores, in the fields table's `member_access` column, what a member may
   * do with it on their own record. A resource whose records aren't members has no such level.
   */
  storesMemberLevel: boolean;
}
