import errors from '@tryghost/errors';
import type { Knex } from 'knex';
import { Condition } from './condition';
import type { ParsedFilter } from './parse';
import { type FilterTables, forSql, querySQL } from './sql';
import type { FilterContext, Transform } from './steps';

const EVERY_ROW: ParsedFilter = Object.freeze({});

function parsedFrom(filter: Condition | undefined): ParsedFilter {
  if (filter === undefined || filter === null) {
    return EVERY_ROW;
  }
  if (!(filter instanceof Condition)) {
    throw new errors.IncorrectUsageError({
      message:
        'A filter must be a Condition: build it with the filter builder, or read filter text with parseCondition.',
    });
  }
  return structuredClone(filter.node);
}

export class Filter {
  readonly #parsed: ParsedFilter;

  private constructor(parsed: ParsedFilter) {
    this.#parsed = parsed;
  }

  static async resolve(
    filter: Condition | undefined,
    transforms: readonly Transform[],
    context: FilterContext,
  ): Promise<Filter> {
    let parsed = parsedFrom(filter);
    for (const transform of transforms) {
      parsed = await transform(parsed, context);
    }
    return new Filter(forSql(parsed));
  }

  /** Adds the filter's conditions to `qb`'s WHERE clause; see `querySQL`. */
  querySQL(qb: Knex.QueryBuilder, tables: FilterTables): void {
    querySQL(qb, this.#parsed, tables);
  }
}
