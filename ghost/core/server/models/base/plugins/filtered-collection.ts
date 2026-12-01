import { hasPosts } from '@tryghost/bookshelf-plugins';
import type { HasPostsConfig } from '@tryghost/bookshelf-plugins';
import type { Knex } from 'knex';
import { Filter, callerTransformerStep } from '../../../lib/filters';
import type { FilterRelations, FilterStep } from '../../../lib/filters';
import { ResolvedFilter } from './resolved-filter';
import type { FilterOptions, FilterQueries, FilterTarget } from './resolved-filter';

// @types/bookshelf types `Model.extend` as returning `Function` and knows none of the methods
// Ghost's other model plugins add, so this plugin declares the part of Bookshelf it uses.

/**
 * A model as this plugin builds its filtered query: its table, the custom query and search steps
 * the custom query and search plugins add, the relations its filter keys name, and the
 * has-posts constraint a model such as Author declares.
 */
interface FilterableModel extends FilterTarget {
  readonly tableName: string;
  shouldHavePosts?: HasPostsConfig | null;
  query(): Knex.QueryBuilder;
  query(callback: (qb: Knex.QueryBuilder) => void): this;
  applyCustomQuery(options: Readonly<FilterOptions>): void;
  applySearchQuery(options: Readonly<FilterOptions>): void;
  /** How the relations the model's filter keys name join its table. None by default. */
  filterRelations?(): FilterRelations;
  /**
   * Filter text for conditions every query of the model has, in place of the caller's conditions
   * on the same keys. None by default.
   */
  enforcedFilters?(options: Readonly<FilterOptions>): string | null | undefined;
  /**
   * Filter text for conditions the model's queries have unless the caller's filter names their
   * keys. None by default.
   */
  defaultFilters?(options: Readonly<FilterOptions>): string | null | undefined;
}

/** Applies a resolved filter to a model's query. */
type ApplyFilter = (target: FilterableModel) => void;

/** A model class as this plugin uses it: the hook it adds, and `forge`, which makes a new model. */
interface FilterableModelClass {
  forge(): FilterableModel;
  rewriteFilteredQuery(query: Knex.QueryBuilder, options: Readonly<FilterOptions>): void;
}

/** The base model class every Ghost model extends, as far as this plugin uses it. */
interface BaseModel {
  extend(prototypeProperties: object, classProperties: object): BaseModel;
}

/** The Bookshelf instance as far as this plugin uses it: the base model it extends. */
interface FilterPluginBookshelf {
  Model: BaseModel;
}

/**
 * A new model of `Model`'s kind with its custom query, the filter, its default and enforced
 * filters and the search applied to its query, then the model's own rewrite of that query.
 * @param Model - the model class the filter was resolved for
 * @param options - the resolved options
 * @param applyFilter - applies the resolved filter to the new model's query
 */
function filteredCollection(
  Model: FilterableModelClass,
  options: Readonly<FilterOptions>,
  applyFilter: ApplyFilter,
): FilterableModel {
  const collection = Model.forge();

  // Apply model-specific query behavior
  collection.applyCustomQuery(options);

  // Add Filter behavior
  applyFilter(collection);

  // Apply model-specific search behavior
  collection.applySearchQuery(options);

  // Authors are hidden unless they have posts. Apply that constraint before
  // fetchPage clones its count query so pagination cannot reveal hidden staff.
  // Keep this author-specific: tags have separate, established count semantics.
  if (collection.shouldHavePosts?.joinTable === 'posts_authors') {
    collection.query(hasPosts.addHasPostsWhere(collection.tableName, collection.shouldHavePosts));
    collection.shouldHavePosts = null;
  }

  Model.rewriteFilteredQuery(collection.query(), options);

  return collection;
}

/** The queries of `Model` with a filter that `applyFilter` applies. */
function filterQueries(
  Model: FilterableModelClass,
  applyFilter: ApplyFilter,
): FilterQueries<FilterableModel> {
  return {
    collection: (options) => filteredCollection(Model, options, applyFilter),
    apply: applyFilter,
  };
}

/**
 * Resolves the filter in `options` for `Model` through `steps`: parses it once, runs each step on
 * it in order with `options` as the context, merges in the model's enforced and default filters,
 * and returns the resolved filter, whose queries compile the result with the model's filter
 * relations.
 */
export async function resolveFilterWithSteps(
  Model: FilterableModelClass,
  steps: readonly FilterStep[],
  options: FilterOptions,
): Promise<ResolvedFilter<FilterableModel>> {
  const model = Model.forge();
  const filter = await Filter.resolve(options.filter, steps, options, {
    enforced: model.enforcedFilters?.(options) || undefined,
    defaults: model.defaultFilters?.(options) || undefined,
  });
  return new ResolvedFilter(
    { ...options },
    filterQueries(Model, (target) => {
      const tables = { relations: target.filterRelations?.() ?? {} };
      target.query((qb) => filter.querySQL(qb, tables));
    }),
  );
}

export default function filteredCollectionPlugin(Bookshelf: FilterPluginBookshelf): void {
  Bookshelf.Model = Bookshelf.Model.extend(
    {},
    {
      /**
       * Rewrites, in place, the query a resolved filter built for this model, before the query
       * runs. It's called with the knex query builder and the resolved options, and a rewrite
       * must select the same rows. None by default.
       */
      rewriteFilteredQuery() {},

      /**
       * Resolves the filter in `options` with the caller's own rewrite as its only step, such as
       * the Content API's check for the fields it exposes, and returns the resolved filter, whose
       * query(), collection() and applyTo() build this model's filtered queries with its enforced
       * and default filters. A model whose filter needs steps of its own overrides this and calls
       * resolveFilterWithSteps with them.
       */
      async resolveFilter(
        this: FilterableModelClass,
        options: FilterOptions,
      ): Promise<ResolvedFilter<FilterableModel>> {
        return resolveFilterWithSteps(
          this,
          [callerTransformerStep(options.mongoTransformer)],
          options,
        );
      },
    },
  );
}
