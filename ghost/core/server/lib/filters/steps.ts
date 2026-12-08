import errors from '@tryghost/errors';
import { expandFilters, mapKeyValues, mergeFilters, rejectStatements } from '@tryghost/mongo-utils';
import type { Knex } from 'knex';
import { Condition } from './condition';
import { expandAllFilters } from './nql-utils';
import { type ParsedFilter, isParsedFilter, parseFilter, unreadableFilter } from './parse';
import { statementsIn } from './read';

export interface FilterContext {
  readonly transacting?: Knex.Transaction;
  readonly context?: { readonly public?: boolean; readonly internal?: boolean };
}

export type Transform = (
  filter: ParsedFilter,
  context: FilterContext,
) => ParsedFilter | Promise<ParsedFilter>;

export type Step = (filter: ParsedFilter, context: FilterContext) => ParsedFilter;

export function listOf<T extends Transform>(oneOrMany: T | readonly T[]): readonly T[] {
  return typeof oneOrMany === 'function' ? [oneOrMany] : oneOrMany;
}

export function refine(
  condition: Condition | undefined,
  steps: Step | readonly Step[],
  context: FilterContext = {},
): Condition | undefined {
  const start: ParsedFilter = condition ? structuredClone(condition.node) : {};
  const refined = listOf(steps).reduce((filter, step) => step(filter, context), start);
  return statementsIn(refined).length > 0 ? new Condition(refined) : undefined;
}

export function narrow(condition: Condition): Step {
  return (filter) =>
    statementsIn(filter).length > 0 ? { $and: [filter, condition.node] } : condition.node;
}

export function defaultUnless(names: (key: string) => boolean, condition: Condition): Step {
  const fallback = narrow(condition);
  return (filter, context) =>
    statementsIn(filter).some(({ key }) => names(key)) ? filter : fallback(filter, context);
}

export function drop(rejects: (key: string) => boolean): Step {
  return (filter) => {
    const kept: unknown = rejectStatements(filter, rejects);
    return isParsedFilter(kept) ? kept : {};
  };
}

export function alias(renames: Readonly<Record<string, string>>): Step {
  const expansions = Object.entries(renames).map(([key, replacement]) => ({ key, replacement }));
  return (filter) => expandFilters(filter, expansions);
}

function rejectKeys(filter: ParsedFilter, rejects: (key: string) => boolean): ParsedFilter {
  const rejected = statementsIn(filter).find(({ key }) => rejects(key))?.key;
  if (rejected !== undefined) {
    throw unreadableFilter(
      'FILTER_KEY_REFUSED',
      new errors.BadRequestError({ context: `Filtering by ${rejected} is not allowed.` }),
    );
  }
  return filter;
}

export function only(keys: Iterable<string>): Step {
  const allowed = new Set(keys);
  return (filter) => rejectKeys(filter, (key) => !allowed.has(key));
}

export function never(keys: Iterable<string>): Step {
  const forbidden = new Set([...keys].map((key) => key.toLowerCase()));
  return (filter) =>
    rejectKeys(filter, (key) =>
      key
        .toLowerCase()
        .split('.')
        .some((segment) => forbidden.has(segment)),
    );
}

/** A filter key that stands for another key together with a condition. */
export interface KeyWithCondition {
  /** The key a filter uses, such as `opened_emails.post_id`. */
  readonly key: string;
  /** The key it stands for, such as `emails.post_id`. */
  readonly replacement: string;
  readonly condition: string;
}

export function aliasWith({ key, replacement, condition }: KeyWithCondition): Step {
  const expansions = [{ key, replacement, expansion: parseFilter(condition) }];
  const expandsKey = (name: string) => name === key;
  return (filter) => expandFilters(expandAllFilters(filter, expandsKey), expansions);
}

export interface KeyWithValues {
  readonly key: string;
  readonly replacement: string;
  readonly values: readonly { readonly from: unknown; readonly to: unknown }[];
}

export function aliasValues({ key, replacement, values }: KeyWithValues): Step {
  return mapKeyValues({ key: { from: key, to: replacement }, values });
}

type ConditionFor = Condition | ((context: FilterContext) => Condition | undefined);

function conditionFor(condition: ConditionFor, context: FilterContext): ParsedFilter | undefined {
  return (condition instanceof Condition ? condition : condition(context))?.node;
}

export function enforce(condition: ConditionFor): Step {
  return (filter, context) => {
    const enforced = conditionFor(condition, context);
    return enforced ? mergeFilters(enforced, filter) : filter;
  };
}

export function defaultTo(condition: ConditionFor): Step {
  return (filter, context) => {
    const fallback = conditionFor(condition, context);
    return fallback ? mergeFilters(filter, fallback) : filter;
  };
}

export const WITHHELD_FIELDS = ['password', 'token', 'gift_link_token', 'secret'] as const;
