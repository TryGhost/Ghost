import type { Knex } from 'knex';
import type { Tables } from 'knex/types/tables';
import { ensureTransaction } from './ensure-transaction';

declare const writtenThroughHandle: unique symbol;

/**
 * The insert, update and upsert type Knex is given for a table whose writes go through a
 * `WriteHandle`. A value of this type can't be made, so `knex('<table>').insert()`, `.upsert()`
 * and `.update()` given an object don't compile on a connection or a transaction. `Entry` is the
 * table's types as a handle's `write` gives them.
 */
export interface OnlyThroughWriteHandle<Entry> {
  readonly [writtenThroughHandle]: Entry;
}

/** A table's entry in Knex's `Tables`, as `SchemaTable` builds it. */
type TableEntry = Knex.CompositeTableType<object, unknown, unknown, unknown>;

/**
 * `Entry` as the table's entry in Knex's `Tables`, for a table that is only written through a
 * `WriteHandle`:
 *
 *     declare module 'knex/types/tables' {
 *       interface Tables {
 *         gift_links: WrittenThroughHandle<SchemaTable<'gift_links'>>;
 *       }
 *     }
 *
 * A query of the table reads rows as `Entry` does. Inserts, upserts and updates given an object
 * compile only on the query a handle's `write` returns, which takes them as `Entry` does.
 */
export type WrittenThroughHandle<Entry extends TableEntry> = Knex.CompositeTableType<
  Entry['base'],
  OnlyThroughWriteHandle<Entry>,
  OnlyThroughWriteHandle<Entry>,
  OnlyThroughWriteHandle<Entry>
>;

/** The entry a table was given inside its `WrittenThroughHandle`, or never for any other table. */
type EntryOf<Declared> = Declared extends {
  insert: OnlyThroughWriteHandle<infer Entry extends TableEntry>;
}
  ? Entry
  : never;

/** The tables whose entry in Knex's `Tables` is a `WrittenThroughHandle`. */
type HandledTable = {
  [Table in keyof Tables]: [EntryOf<Tables[Table]>] extends [never] ? never : Table;
}[keyof Tables] &
  string;

/**
 * Writes to the tables declared `WrittenThroughHandle`, inside one transaction. Only
 * `withWriteHandle` makes one, and only inside the transaction it opens or joins, so every write
 * through a handle is part of a transaction. The class is exported as a type only, and its
 * private field means no other object passes for one.
 */
class WriteHandle {
  readonly #transaction: Knex.Transaction;

  constructor(transaction: Knex.Transaction) {
    this.#transaction = transaction;
  }

  /**
   * The transaction the handle writes in. Reads, row locks and anything the command reports its
   * change to go through it, so they see the handle's writes and are committed or rolled back
   * with them.
   */
  get transaction(): Knex.Transaction {
    return this.#transaction;
  }

  /** A query of `table`, in the handle's transaction, that takes the writes its entry allows. */
  write<Table extends HandledTable>(table: Table) {
    return this.#transaction<EntryOf<Tables[Table]>>(table);
  }
}

export type { WriteHandle };

/**
 * Runs `fn` with a write handle, inside one transaction, as `ensureTransaction` does: when
 * `executor` is already a transaction, the handle writes in that transaction and nothing is
 * committed here; when `executor` is a plain connection, a new transaction is opened on it,
 * committed when `fn` resolves and rolled back when `fn` rejects.
 */
export function withWriteHandle<T>(
  executor: Knex | Knex.Transaction,
  fn: (handle: WriteHandle) => Promise<T>,
): Promise<T> {
  return ensureTransaction(executor, (transaction) => fn(new WriteHandle(transaction)));
}
