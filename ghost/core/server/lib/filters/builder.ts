import type { TableName } from '../../data/schema/schema';
import type { RowUpdate } from '../db-types/tables';
import { Condition } from './condition';

export type Value = string | number | boolean | Date;

type Key<Row> = Extract<keyof Row, string>;
type ValueOf<Row, K extends keyof Row> = Extract<Row[K], Value>;

export interface Builder<Row> {
  eq: <K extends Key<Row>>(key: K, value: ValueOf<Row, K>) => Condition;
  ne: <K extends Key<Row>>(key: K, value: ValueOf<Row, K> | null) => Condition;
  in: <K extends Key<Row>>(key: K, values: readonly ValueOf<Row, K>[]) => Condition;
  notIn: <K extends Key<Row>>(key: K, values: readonly ValueOf<Row, K>[]) => Condition;
  isNull: (key: Key<Row>) => Condition;
  lt: <K extends Key<Row>>(key: K, value: ValueOf<Row, K>) => Condition;
  lte: <K extends Key<Row>>(key: K, value: ValueOf<Row, K>) => Condition;
  gt: <K extends Key<Row>>(key: K, value: ValueOf<Row, K>) => Condition;
  gte: <K extends Key<Row>>(key: K, value: ValueOf<Row, K>) => Condition;
  and: (first: Condition, ...rest: Condition[]) => Condition;
  or: (first: Condition, ...rest: Condition[]) => Condition;
}

function carried(value: Value): string | number | boolean {
  return value instanceof Date ? value.toISOString() : value;
}

function compare(key: string, operator: string, value: unknown): Condition {
  return new Condition({ [key]: { [operator]: value } });
}

function group(operator: '$and' | '$or', first: Condition, rest: readonly Condition[]): Condition {
  if (rest.length === 0) {
    return first;
  }
  return new Condition({ [operator]: [first, ...rest].map((condition) => condition.node) });
}

export function eq(key: string, value: Value): Condition {
  return new Condition({ [key]: carried(value) });
}

export function ne(key: string, value: Value | null): Condition {
  return compare(key, '$ne', value === null ? null : carried(value));
}

function inList(key: string, values: readonly Value[]): Condition {
  return compare(key, '$in', values.map(carried));
}

export { inList as in };

export function notIn(key: string, values: readonly Value[]): Condition {
  return compare(key, '$nin', values.map(carried));
}

export function isNull(key: string): Condition {
  return new Condition({ [key]: null });
}

export function lt(key: string, value: Value): Condition {
  return compare(key, '$lt', carried(value));
}

export function lte(key: string, value: Value): Condition {
  return compare(key, '$lte', carried(value));
}

export function gt(key: string, value: Value): Condition {
  return compare(key, '$gt', carried(value));
}

export function gte(key: string, value: Value): Condition {
  return compare(key, '$gte', carried(value));
}

export function and(first: Condition, ...rest: Condition[]): Condition {
  return group('$and', first, rest);
}

export function or(first: Condition, ...rest: Condition[]): Condition {
  return group('$or', first, rest);
}

export function on<Table extends TableName>(_table: Table): Builder<RowUpdate<Table>> {
  return { eq, ne, in: inList, notIn, isNull, lt, lte, gt, gte, and, or };
}
