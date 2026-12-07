import type { SchemaRelation } from '../../data/schema/relations';
import type { FilterRelations } from './sql';

export function joinOf(relation: SchemaRelation): object {
  const named = {
    tableName: relation.target,
    ...(relation.as === undefined ? {} : { tableNameAs: relation.as }),
  };
  if (relation.type !== 'manyToMany') {
    return { ...named, type: relation.type, joinFrom: relation.from };
  }
  return {
    ...named,
    type: relation.type,
    joinTable: relation.through,
    joinFrom: relation.from,
    joinTo: relation.to,
    ...(relation.toForeign === undefined ? {} : { joinToForeign: relation.toForeign }),
    ...(relation.joinType === undefined ? {} : { joinType: relation.joinType }),
  };
}

export function joinsFor<const Declared extends Readonly<Record<string, SchemaRelation>>>(
  declared: Declared,
  names: readonly (keyof Declared & string)[],
): FilterRelations {
  return Object.fromEntries(names.map((name) => [name, joinOf(declared[name])]));
}
