import type { TableName } from '../../data/schema/schema';
import type { PathOf } from './relations';
import type { KeyRewrites, Transform } from './steps';

type RewritesOf<Step> = Step extends { readonly rewrites?: infer Rewrites extends KeyRewrites }
  ? Rewrites
  : never;

type Consumed<Step> = keyof RewritesOf<Step> & string;

type Produced<Step> = RewritesOf<Step>[keyof RewritesOf<Step>];

type ConsumedBy<Steps extends readonly unknown[]> = {
  [Index in keyof Steps]: Consumed<Steps[Index]>;
}[number];

type CheckedStep<Step, Allowed extends string> =
  string extends Consumed<Step>
    ? Transform<{ readonly 'declare the keys this step rewrites': never }>
    : string extends Produced<Step>
      ? Step
      : Produced<Step> extends Allowed
        ? Step
        : Transform<{ readonly [Key in Consumed<Step>]: Allowed }>;

type CheckedSteps<Steps extends readonly unknown[], Paths extends string> = Steps extends readonly [
  infer First,
  ...infer Rest,
]
  ? readonly [CheckedStep<First, Paths | ConsumedBy<Rest>>, ...CheckedSteps<Rest, Paths>]
  : readonly [];

type ReadsThrough<Steps extends readonly unknown[], Key> = Steps extends readonly [
  infer First,
  ...infer Rest,
]
  ? Key extends Consumed<First>
    ? ReadsThrough<Rest, RewritesOf<First>[Key]>
    : ReadsThrough<Rest, Key>
  : Key;

export interface FilterDescription<
  Table extends TableName,
  Relations,
  Steps extends readonly Transform[],
> {
  readonly table: Table;
  readonly relations: Relations;
  readonly transforms: Steps;
}

export function describeFilter<
  Table extends TableName,
  const Relations,
  const Steps extends readonly Transform[],
>(
  table: Table,
  relations: Relations,
  transforms: Steps & NoInfer<CheckedSteps<Steps, PathOf<Table, Relations>>>,
): FilterDescription<Table, Relations, Steps> {
  return { table, relations, transforms };
}

export type AcceptedKeys<Description> =
  Description extends FilterDescription<infer Table, infer Relations, infer Steps>
    ? PathOf<Table, Relations> | ConsumedBy<Steps>
    : never;

export type ReadsOf<Description, Key extends AcceptedKeys<Description>> =
  Description extends FilterDescription<TableName, unknown, infer Steps>
    ? ReadsThrough<Steps, Key>
    : never;
