import type { Knex } from 'knex';
import { Condition } from './condition';
import { type ParsedFilter, parseFilter } from './parse';
import { type FilterTables, forSql, querySQL } from './sql';
import type { FilterContext, Transform } from './steps';

const EVERY_ROW: ParsedFilter = Object.freeze({});

function parsedFrom(filter: string | Condition | undefined): ParsedFilter {
  if (filter instanceof Condition) {
    return structuredClone(filter.node);
  }
  return filter ? parseFilter(filter) : EVERY_ROW;
}

export class Filter {
  readonly #parsed: ParsedFilter;

  private constructor(parsed: ParsedFilter) {
    this.#parsed = parsed;
  }

  static async resolve(
    filter: string | Condition | undefined,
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
