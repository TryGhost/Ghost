import type { TableName } from '../../data/schema/schema';
import type { ColumnName } from '../db-types/tables';

type AnyColumn<Table extends TableName> = Table extends TableName ? ColumnName<Table> : never;

type QualifiedColumn<Table extends TableName> = {
  [Name in Table]: `${Name}.${ColumnName<Name>}`;
}[Table];

type TableOf<Value> = Value extends TableName ? Value : TableName;

type TargetOf<Relation> = Relation extends { readonly tableName: infer Target }
  ? TableOf<Target>
  : TableName;

type JoinTableOf<Relation> = Relation extends { readonly joinTable: infer JoinTable }
  ? TableOf<JoinTable>
  : TableName;

type JoinsOf<Relation> = Relation extends { readonly joins: infer Joins } ? Joins : readonly [];

type JoinedTable<Join> = Join extends { readonly tableName: infer Joined }
  ? TableOf<Joined>
  : TableName;

type JoinedTables<Joins> = Joins extends readonly unknown[] ? JoinedTable<Joins[number]> : never;

interface ManyToMany<Target extends TableName, JoinTable extends TableName> {
  readonly type: 'manyToMany';
  readonly tableName: Target;
  readonly tableNameAs?: string;
  readonly joinTable: JoinTable;
  readonly joinFrom: AnyColumn<JoinTable>;
  readonly joinTo: AnyColumn<JoinTable>;
  readonly joinToForeign?: AnyColumn<Target>;
}

interface OneToOne<Target extends TableName> {
  readonly type: 'oneToOne';
  readonly tableName: Target;
  readonly tableNameAs?: string;
  readonly joinFrom: AnyColumn<Target>;
}

interface Join<Joined extends TableName, Previous extends TableName> {
  readonly tableName: Joined;
  readonly from: AnyColumn<Joined>;
  readonly to: AnyColumn<Previous>;
}

type CheckedJoins<Joins, Previous extends TableName> = Joins extends readonly [
  infer First,
  ...infer Rest,
]
  ? readonly [Join<JoinedTable<First>, Previous>, ...CheckedJoins<Rest, JoinedTable<First>>]
  : readonly [];

interface Aggregate<Target extends TableName, Joins> {
  readonly type: 'aggregate';
  readonly tableName: Target;
  readonly joinFrom: AnyColumn<Target>;
  readonly aggregate: {
    readonly fn: string;
    readonly column: QualifiedColumn<Target | JoinedTables<Joins>>;
  };
  readonly joins?: CheckedJoins<Joins, Target>;
  readonly wheres?: {
    readonly [Column in QualifiedColumn<Target | JoinedTables<Joins>>]?: unknown;
  };
}

type Checked<Relation> = Relation extends { readonly type: 'manyToMany' }
  ? ManyToMany<TargetOf<Relation>, JoinTableOf<Relation>>
  : Relation extends { readonly type: 'oneToOne' }
    ? OneToOne<TargetOf<Relation>>
    : Relation extends { readonly type: 'aggregate' }
      ? Aggregate<TargetOf<Relation>, JoinsOf<Relation>>
      : { readonly type: 'manyToMany' | 'oneToOne' | 'aggregate' };

export function defineRelations<
  const Relations extends { readonly [Name in keyof Relations]: Checked<Relations[Name]> },
>(relations: Relations): Relations {
  return relations;
}

type RelationPath<Name extends string, Relation> = Relation extends { readonly type: 'aggregate' }
  ? Name
  : Relation extends { readonly tableName: infer Target extends TableName }
    ?
        | Name
        | `${Name}.${ColumnName<Target>}`
        | (Relation extends { readonly joinTable: infer JoinTable extends TableName }
            ? QualifiedColumn<JoinTable>
            : never)
    : never;

export type PathOf<Table extends TableName, Relations> =
  | ColumnName<Table>
  | QualifiedColumn<Table>
  | { [Name in keyof Relations & string]: RelationPath<Name, Relations[Name]> }[keyof Relations &
      string];
