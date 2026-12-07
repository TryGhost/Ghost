import type { Column, SchemaRelation } from '../../data/schema/relations';
import type { TableName } from '../../data/schema/schema';
import { joinOf } from './joins';
import type { FilterRelations } from './sql';
import type { KeyRewrites, Transform } from './steps';

type AnyColumn<Table extends TableName> = Table extends TableName ? Column<Table> : never;

export type Qualified<Table extends TableName> = Table extends TableName
  ? `${Table}.${Column<Table>}`
  : never;

type TableOf<Value> = Value extends TableName ? Value : TableName;

type JoinedTable<Join> = Join extends { readonly tableName: infer Joined }
  ? TableOf<Joined>
  : TableName;

type JoinedTables<Joins> = Joins extends readonly unknown[] ? JoinedTable<Joins[number]> : never;

type CheckedJoins<Joins, Previous extends TableName> = Joins extends readonly [
  infer First,
  ...infer Rest,
]
  ? readonly [
      {
        readonly tableName: JoinedTable<First>;
        readonly from: AnyColumn<JoinedTable<First>>;
        readonly to: AnyColumn<Previous>;
      },
      ...CheckedJoins<Rest, JoinedTable<First>>,
    ]
  : readonly [];

interface Aggregate {
  readonly type: 'aggregate';
  readonly tableName: string;
  readonly joinFrom: string;
  readonly aggregate: { readonly fn: string; readonly column: string };
  readonly joins?: readonly {
    readonly tableName: string;
    readonly from: string;
    readonly to: string;
  }[];
  readonly wheres?: Readonly<Record<string, unknown>>;
}

interface OneToOneJoin {
  readonly type: 'oneToOne';
  readonly tableName: TableName;
  readonly tableNameAs?: string;
  readonly joinFrom: string;
}

export type FilterOnlyRelation = Aggregate | OneToOneJoin;

type CheckedAggregate<Target extends TableName, Joins> = {
  readonly type: 'aggregate';
  readonly tableName: Target;
  readonly joinFrom: AnyColumn<Target>;
  readonly aggregate: {
    readonly fn: string;
    readonly column: Qualified<Target | JoinedTables<Joins>>;
  };
  readonly joins?: CheckedJoins<Joins, Target>;
  readonly wheres?: { readonly [Name in Qualified<Target | JoinedTables<Joins>>]?: unknown };
};

type CheckedFilterOnly<Relation> = Relation extends {
  readonly type: 'aggregate';
  readonly tableName: infer Target;
}
  ? CheckedAggregate<
      TableOf<Target>,
      Relation extends { readonly joins: infer Joins } ? Joins : readonly []
    >
  : FilterOnlyRelation;

type SchemaRelationPath<Name extends string, Relation> = Relation extends {
  readonly target: infer Target extends TableName;
}
  ?
      | Name
      | `${Name}.${Column<Target>}`
      | (Relation extends { readonly through: infer Through extends TableName }
          ? Qualified<Through>
          : never)
  : never;

type FilterOnlyPath<Name extends string, Relation> = Relation extends { readonly type: 'aggregate' }
  ? Name
  : Relation extends { readonly tableName: infer Target extends TableName }
    ? Name | `${Name}.${Column<Target>}`
    : never;

export type PathOf<Table extends TableName, Relations, FilterOnly> =
  | Column<Table>
  | Qualified<Table>
  | {
      [Name in keyof Relations & string]: SchemaRelationPath<Name, Relations[Name]>;
    }[keyof Relations & string]
  | {
      [Name in keyof FilterOnly & string]: FilterOnlyPath<Name, FilterOnly[Name]>;
    }[keyof FilterOnly & string];

type RewritesOf<Step> = Step extends { readonly rewrites?: infer Rewrites extends KeyRewrites }
  ? Rewrites
  : never;

type Consumed<Step> = keyof RewritesOf<Step> & string;

type KeysIn<Rewrite> = Rewrite extends readonly (infer Key)[] ? Key : Rewrite;

type Produced<Step> = KeysIn<RewritesOf<Step>[keyof RewritesOf<Step>]>;

type ConsumedBy<Steps extends readonly unknown[]> = {
  [Index in keyof Steps]: Consumed<Steps[Index]>;
}[number];

type CheckedStep<Step, Allowed extends string> =
  string extends Consumed<Step>
    ? { readonly rewrites: { readonly 'declare the keys this step rewrites': never } }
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
    ? ReadsThrough<Rest, KeysIn<RewritesOf<First>[Key]>>
    : ReadsThrough<Rest, Key>
  : Key;

export interface FilterDescription<
  Table extends TableName,
  Relations extends Readonly<Record<string, SchemaRelation>>,
  FilterOnly extends Readonly<Record<string, FilterOnlyRelation>>,
  Steps extends readonly Transform[],
> {
  readonly table: Table;
  readonly relations: Relations;
  readonly filterOnly: FilterOnly;
  readonly transforms: Steps;
  readonly filterRelations: FilterRelations;
}

export type AnyFilterDescription = FilterDescription<
  TableName,
  Readonly<Record<string, SchemaRelation>>,
  Readonly<Record<string, FilterOnlyRelation>>,
  readonly Transform[]
>;

export function describeFilter<
  Table extends TableName,
  const Relations extends Readonly<Record<string, SchemaRelation>>,
  const FilterOnly extends {
    readonly [Name in keyof FilterOnly]: Name extends keyof Relations
      ? never
      : CheckedFilterOnly<FilterOnly[Name]>;
  },
  const Steps extends readonly Transform[],
>(description: {
  readonly table: Table;
  readonly relations: Relations;
  readonly filterOnly: FilterOnly;
  readonly transforms: Steps & NoInfer<CheckedSteps<Steps, PathOf<Table, Relations, FilterOnly>>>;
}): FilterDescription<Table, Relations, FilterOnly, Steps> {
  const joins = Object.entries(description.relations).map(([name, relation]) => [
    name,
    joinOf(relation),
  ]);
  return {
    ...description,
    filterRelations: { ...Object.fromEntries(joins), ...description.filterOnly },
  };
}

export type AcceptedKeys<Description> =
  Description extends FilterDescription<infer Table, infer Relations, infer FilterOnly, infer Steps>
    ? PathOf<Table, Relations, FilterOnly> | ConsumedBy<Steps>
    : never;

export type ReadsOf<Description, Key extends AcceptedKeys<Description>> = Description extends {
  readonly transforms: infer Steps extends readonly Transform[];
}
  ? ReadsThrough<Steps, Key>
  : never;
