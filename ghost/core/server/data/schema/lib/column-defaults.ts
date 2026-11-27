import DatabaseInfo from '@tryghost/database-info';
import type { Knex } from 'knex';

/**
 * The expressions a column can default to, by the name its `defaultExpression` gives, on each
 * database. MySQL's is written as MySQL reports it back in `information_schema.COLUMNS`, so the
 * check that compares a migrated database with schema.ts compares the two as text.
 */
const EXPRESSIONS = {
  /**
   * The time the row is written, to the second, in UTC whatever the connection's time zone. On
   * SQLite it is text in the format Ghost writes a time in.
   */
  utc_timestamp: { mysql: 'utc_timestamp()', sqlite: 'CURRENT_TIMESTAMP' },
} as const;

/** The name of an expression a column can default to. */
export type DefaultExpression = keyof typeof EXPRESSIONS;

/**
 * A `dateTime` column's `defaultExpression`, as schema.ts declares it. A column declares a
 * `defaultTo` value or a `defaultExpression`, not both, and a column with a `defaultExpression`
 * has no `precision`, as the expressions are to the second.
 */
export type DefaultExpressionColumn =
  | { defaultExpression?: never }
  | {
      defaultTo?: never;
      precision?: never;
      /**
       * What the database fills the column with when an insert leaves it out, evaluated as the
       * row is written, where `defaultTo` gives a value that is the same for every row.
       */
      defaultExpression?: DefaultExpression;
    };

/** The SQL expression `name` stands for on MySQL, as MySQL reports it back. */
export function defaultExpressionSql(name: DefaultExpression): string {
  return EXPRESSIONS[name].mysql;
}

/**
 * The default a column that declares `name` gets on the database `knex` connects to. MySQL takes
 * an expression default in parentheses.
 */
export function defaultExpressionOn(knex: Knex, name: DefaultExpression): Knex.Raw {
  return DatabaseInfo.isSQLite(knex)
    ? knex.raw(EXPRESSIONS[name].sqlite)
    : knex.raw(`(${defaultExpressionSql(name)})`);
}
