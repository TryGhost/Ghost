import errors from '@tryghost/errors';
import { mergeFilters } from '@tryghost/mongo-utils';
import type { Knex } from 'knex';
import { type ParsedFilter, isParsedFilter, parseFilter, unreadableFilter } from './parse';
import { type FilterTables, forSql, querySQL } from './sql';
import type { FilterContext, Transform } from './steps';

export interface MergedFilters {
  /**
   * Conditions the query always has, in place of the filter's conditions on the same keys, such
   * as `status:active` whatever status the filter asks for.
   */
  readonly enforced?: string;
  /**
   * Conditions the query has unless the filter or the enforced conditions have a condition on the
   * same key, such as `deleted:false` unless the filter names `deleted`.
   */
  readonly defaults?: string;
}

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

export class Filter {
  readonly #parsed: ParsedFilter | undefined;

  private constructor(parsed: ParsedFilter | undefined) {
    this.#parsed = parsed;
  }

  static async resolve(
    text: string | undefined,
    transforms: readonly Transform[],
    context: FilterContext,
    { enforced, defaults }: MergedFilters = {},
  ): Promise<Filter> {
    let parsed = text ? parseFilter(text) : undefined;
    if (parsed !== undefined) {
      for (const transform of transforms) {
        parsed = await transformed(parsed, transform, context);
      }
    }
    const merged =
      enforced || defaults
        ? mergeFilters(
            enforced ? parseFilter(enforced) : undefined,
            parsed,
            defaults ? parseFilter(defaults) : undefined,
          )
        : parsed;
    return new Filter(
      merged === undefined ? undefined : await transformed(merged, forSql, context),
    );
  }

  /**
   * Adds the filter's conditions to `qb`'s WHERE clause; see `querySQL`. Adds nothing when there's
   * no filter.
   */
  querySQL(qb: Knex.QueryBuilder, tables: FilterTables): void {
    if (this.#parsed !== undefined) {
      querySQL(qb, this.#parsed, tables);
    }
  }
}
