import { mergeFilters } from '@tryghost/mongo-utils';
import type { Knex } from 'knex';
import { type ParsedFilter, parseFilter } from './parse';
import { type FilterTables, querySQL } from './sql';
import type { FilterContext, FilterStep } from './steps';

/**
 * Filter text a filter is merged with after its steps, written in the keys the query compiles,
 * since no step rewrites it.
 */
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

/**
 * A filter read from its text and rewritten by each of its steps, ready to build a query from.
 * The text is parsed once, here, and the steps run once, in order, so the filter can build any
 * number of queries without reading anything again.
 */
export class Filter {
  /**
   * The filter after its steps, merged with its enforced and default conditions, or undefined
   * when there's no filter and every row matches.
   */
  readonly #parsed: ParsedFilter | undefined;

  private constructor(parsed: ParsedFilter | undefined) {
    this.#parsed = parsed;
  }

  /**
   * Parses `text` and passes the parsed filter through each of `steps` in turn, each one
   * receiving the filter the one before it returned. Empty or missing text is no filter, and no
   * step runs. Then merges in `enforced` and `defaults` in the order `@tryghost/nql` merges a
   * model's filters: the enforced conditions, the filter's conditions on keys they don't name,
   * then the default conditions on keys neither names. Both apply with or without text. Throws
   * `unreadableFilter` when the text, `enforced` or `defaults` doesn't parse, and whatever a step
   * throws to reject the filter.
   */
  static async resolve(
    text: string | undefined,
    steps: readonly FilterStep[],
    context: FilterContext,
    { enforced, defaults }: MergedFilters = {},
  ): Promise<Filter> {
    let parsed = text ? parseFilter(text) : undefined;
    if (parsed !== undefined) {
      for (const step of steps) {
        parsed = await step(parsed, context);
      }
    }
    if (!enforced && !defaults) {
      return new Filter(parsed);
    }
    return new Filter(
      mergeFilters(
        enforced ? parseFilter(enforced) : undefined,
        parsed,
        defaults ? parseFilter(defaults) : undefined,
      ),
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
