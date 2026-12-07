import errors from '@tryghost/errors';
import type { Column } from '../../data/schema/relations';
import schema, { type TableName } from '../../data/schema/schema';
import type {
  AcceptedKeys,
  AnyFilterDescription,
  FilterOnlyRelation,
  Qualified,
  ReadsOf,
} from './describe';

type Reads = readonly [key: string, reads: readonly string[]];

function isTable(name: string): name is TableName {
  return Object.hasOwn(schema, name);
}

function columnsOf(table: string): string[] {
  if (!isTable(table)) {
    throw new errors.IncorrectUsageError({ message: `${table} is not a table of the schema.` });
  }
  return Object.keys(schema[table]).filter((name) => !name.startsWith('@@'));
}

function everyColumn(table: string): string[] {
  return columnsOf(table).map((column) => `${table}.${column}`);
}

function columnsAt(prefix: string, table: string): Reads[] {
  return columnsOf(table).map((column): Reads => [`${prefix}.${column}`, [`${table}.${column}`]]);
}

function readsOfFilterOnly(name: string, relation: FilterOnlyRelation): Reads[] {
  if (relation.type === 'aggregate') {
    return [[name, [relation.aggregate.column, ...Object.keys(relation.wheres ?? {})]]];
  }
  return [[name, everyColumn(relation.tableName)], ...columnsAt(name, relation.tableName)];
}

function readsOfPaths({ table, relations, filterOnly }: AnyFilterDescription): Reads[] {
  return [
    ...columnsOf(table).map((column): Reads => [column, [`${table}.${column}`]]),
    ...columnsAt(table, table),
    ...Object.entries(relations).flatMap(([name, relation]): Reads[] => [
      [name, everyColumn(relation.target)],
      ...columnsAt(name, relation.target),
      ...(relation.type === 'manyToMany' ? columnsAt(relation.through, relation.through) : []),
    ]),
    ...Object.entries(filterOnly).flatMap(([name, relation]) => readsOfFilterOnly(name, relation)),
  ];
}

export function readsByKey(
  description: AnyFilterDescription,
): ReadonlyMap<string, readonly string[]> {
  const reads = new Map(readsOfPaths(description));
  for (const step of description.transforms.toReversed()) {
    for (const [key, rewrite] of Object.entries(step.rewrites ?? {})) {
      const through = [rewrite].flat().map((path) => reads.get(path));
      if (through.includes(undefined)) {
        throw new errors.IncorrectUsageError({
          message: `${key} is rewritten into a key nothing reads.`,
        });
      }
      reads.set(
        key,
        through.flatMap((read) => read ?? []),
      );
    }
  }
  return reads;
}

type TargetOf<Relation> = Relation extends { readonly target: infer Target extends TableName }
  ? Target
  : never;

type ThroughOf<Relation> = Relation extends { readonly through: infer Through extends TableName }
  ? Through
  : never;

type AggregateReads<Relation> = Relation extends {
  readonly aggregate: { readonly column: infer Read };
}
  ? Read | (Relation extends { readonly wheres: infer Wheres } ? keyof Wheres : never)
  : never;

type KnownTarget<Relation> = Relation extends { readonly tableName: infer Target extends TableName }
  ? TableName extends Target
    ? never
    : Target
  : never;

type FilterOnlyReads<Relation, Name extends string> = Relation extends {
  readonly type: 'aggregate';
}
  ? AggregateReads<Relation>
  : [KnownTarget<Relation>] extends [never]
    ? string
    : `${KnownTarget<Relation>}.${Name}`;

type PathReads<Table extends TableName, Relations, FilterOnly, Path> = string extends Path
  ? string
  : Path extends Column<Table>
    ? `${Table}.${Path}`
    : Path extends keyof Relations
      ? Qualified<TargetOf<Relations[Path]>>
      : Path extends keyof FilterOnly
        ? FilterOnlyReads<FilterOnly[Path], string>
        : Path extends `${infer Prefix}.${infer Rest}`
          ? Prefix extends keyof Relations
            ? `${TargetOf<Relations[Prefix]>}.${Rest}`
            : Prefix extends keyof FilterOnly
              ? FilterOnlyReads<FilterOnly[Prefix], Rest>
              : Path
          : never;

export type ColumnsRead<Description, Key extends AcceptedKeys<Description>> = Description extends {
  readonly table: infer Table extends TableName;
  readonly relations: infer Relations;
  readonly filterOnly: infer FilterOnly;
}
  ? PathReads<Table, Relations, FilterOnly, ReadsOf<Description, Key>>
  : never;

export type ReachableColumns<Description> = Description extends {
  readonly table: infer Table extends TableName;
  readonly relations: infer Relations;
  readonly filterOnly: infer FilterOnly;
}
  ?
      | Qualified<Table>
      | {
          [Name in keyof Relations]: Qualified<
            TargetOf<Relations[Name]> | ThroughOf<Relations[Name]>
          >;
        }[keyof Relations]
      | {
          [Name in keyof FilterOnly]: FilterOnly[Name] extends { readonly type: 'aggregate' }
            ? AggregateReads<FilterOnly[Name]>
            : Qualified<KnownTarget<FilterOnly[Name]>>;
        }[keyof FilterOnly]
  : never;
