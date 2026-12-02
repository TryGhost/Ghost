import { expandFilters, mergeFilters } from '@tryghost/mongo-utils';
import type { Knex } from 'knex';
import { Condition } from './condition';
import { expandAllFilters } from './nql-utils';
import { type ParsedFilter, parseFilter } from './parse';

export interface FilterContext {
  readonly transacting?: Knex.Transaction;
  readonly mongoTransformer?: Transform;
  readonly context?: { readonly public?: boolean; readonly internal?: boolean };
}

export type Transform = (
  filter: ParsedFilter,
  context: FilterContext,
) => ParsedFilter | Promise<ParsedFilter>;

export const callerTransform: Transform = (filter, context) =>
  context.mongoTransformer ? context.mongoTransformer(filter, context) : filter;

export function alias(renames: Readonly<Record<string, string>>): Transform {
  const expansions = Object.entries(renames).map(([key, replacement]) => ({ key, replacement }));
  return (filter) => expandFilters(filter, expansions);
}

/** A filter key that stands for another key together with a condition. */
export interface KeyWithCondition {
  /** The key a filter uses, such as `opened_emails.post_id`. */
  readonly key: string;
  /** The key it stands for, such as `emails.post_id`. */
  readonly replacement: string;
  readonly condition: string;
}

export function aliasWith({ key, replacement, condition }: KeyWithCondition): Transform {
  const expansions = [{ key, replacement, expansion: parseFilter(condition) }];
  const expandsKey = (name: string) => name === key;
  return (filter) => expandFilters(expandAllFilters(filter, expandsKey), expansions);
}

type ConditionFor = Condition | ((context: FilterContext) => Condition | undefined);

function conditionFor(condition: ConditionFor, context: FilterContext): ParsedFilter | undefined {
  return (condition instanceof Condition ? condition : condition(context))?.node;
}

export function enforce(condition: ConditionFor): Transform {
  return (filter, context) => {
    const enforced = conditionFor(condition, context);
    return enforced ? mergeFilters(enforced, filter) : filter;
  };
}

export function defaultTo(condition: ConditionFor): Transform {
  return (filter, context) => {
    const fallback = conditionFor(condition, context);
    return fallback ? mergeFilters(filter, fallback) : filter;
  };
}
