import errors from '@tryghost/errors';
import type { Knex } from 'knex';
import { Condition } from './condition';
import { type ParsedFilter, isParsedFilter, parseFilter, unreadableFilter } from './parse';
import { type FilterTables, forSql, querySQL } from './sql';
import type { FilterContext, Transform } from './steps';

const EVERY_ROW: ParsedFilter = Object.freeze({});

async function transformed(
  filter: ParsedFilter,
  transform: Transform,
  context: FilterContext,
): Promise<ParsedFilter> {
  let result: ParsedFilter | Promise<ParsedFilter>;
  try {
    result = transform(filter, context);
  } catch (err) {
    throw unreadableFilter(err);
  }
  const resolved: unknown = await result;
  if (!isParsedFilter(resolved)) {
    throw unreadableFilter(
      new errors.IncorrectUsageError({
        message: 'A filter transform returned something other than a filter.',
      }),
    );
  }
  return resolved;
}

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
      parsed = await transformed(parsed, transform, context);
    }
    return new Filter(await transformed(parsed, forSql, context));
  }

  /** Adds the filter's conditions to `qb`'s WHERE clause; see `querySQL`. */
  querySQL(qb: Knex.QueryBuilder, tables: FilterTables): void {
    querySQL(qb, this.#parsed, tables);
  }
}
