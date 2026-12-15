import { splitFilter } from '@tryghost/mongo-utils';
import type { Condition } from './condition';
import { type ParsedFilter, isParsedFilter } from './parse';

export interface Statement {
  readonly key: string;
  readonly value: unknown;
  readonly negated: boolean;
}

const GROUPS = new Set(['$and', '$or', '$nor']);

export function statementsIn(filter: ParsedFilter, negated = false): Statement[] {
  return Object.entries(filter).flatMap(([key, value]): Statement[] => {
    if (!GROUPS.has(key)) {
      return [{ key, value, negated }];
    }
    const children: unknown[] = Array.isArray(value) ? value : [value];
    return children
      .filter(isParsedFilter)
      .flatMap((child) => statementsIn(child, negated || key === '$nor'));
  });
}

export function statementsOf(condition: Condition | undefined): Statement[] {
  return condition ? statementsIn(condition.node) : [];
}

export function splitByKeys(
  condition: Condition,
  keys: readonly string[],
): [ParsedFilter | undefined, ParsedFilter | undefined] {
  return splitFilter(condition.node, keys);
}
