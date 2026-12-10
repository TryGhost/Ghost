import _ from 'lodash';
import { z } from 'zod';
import type { Capability } from '../../../../../../auth/policy/capabilities';
import { isFinerScope } from '../../../../../../auth/policy/scopes';
import { holds, type Reader } from './reader';

/** The fields each scope adds to a record. */
export type FieldsByScope = { readonly [scope: Capability]: z.ZodRawShape };

/**
 * A record's fields, grouped by the scope a reader needs to receive them. Every reader who can
 * read the record receives `always`. Each key in `scopes` adds its fields for a reader with that
 * scope. A scoped reader never receives a field that is in neither, so a field added to a contract
 * reaches a scoped reader only once it is added to a group.
 */
export interface ScopeGroups {
  always: z.ZodObject;
  scopes: FieldsByScope;
}

/**
 * Returns the scopes a reader needs for the group under `scope`. A finer scope, such as
 * `user:read_private`, also requires its resource's read scope when `scopes` has a group for that
 * read scope, as it does for a user on a post. Otherwise `scope` alone is enough.
 */
function requiredScopes(scope: Capability, scopes: FieldsByScope): Capability[] {
  const readScope: Capability = `${scope.split(':')[0]}:read`;
  const needsRead = isFinerScope(scope) && Object.hasOwn(scopes, readScope);

  return needsRead ? [readScope, scope] : [scope];
}

/**
 * Returns the record for a reader: `always`, extended with the group of each scope the reader has.
 * Where two groups add the same object, such as a newsletter's `count`, its fields are merged.
 */
export function schemaFor(reader: Reader, { always, scopes }: ScopeGroups): z.ZodObject {
  let schema = always;

  for (const [scope, fields] of Object.entries(scopes)) {
    const required = requiredScopes(scope as Capability, scopes);

    if (required.every((each) => holds(reader, each))) {
      schema = extendDeep(schema, fields);
    }
  }
  return schema;
}

/** Extends `schema` with `fields`. A field that is an object in both is merged, not replaced. */
function extendDeep(schema: z.ZodObject, fields: z.ZodRawShape): z.ZodObject {
  return schema.extend(
    _.mapValues(fields, (field, key) => {
      const existing = schema.shape[key];
      const bothObjects = existing instanceof z.ZodObject && field instanceof z.ZodObject;

      return bothObjects ? extendDeep(existing, field.shape) : field;
    }),
  );
}

// The fields of a related record, such as a tag or tier, that are returned with a post whatever
// scopes the reader has
const IDENTIFYING_FIELDS = { id: true, name: true, slug: true } as const;

/**
 * Returns the groups of a record when it is related to a post. Its identifying fields need no
 * extra scope, the rest of `always` requires `readScope`, and each of its other groups still
 * requires its own scope.
 */
export function asPostRelation(
  { always, scopes }: ScopeGroups,
  readScope: Capability,
): ScopeGroups {
  const { [readScope]: alreadyUnderRead = {}, ...otherScopes } = scopes;
  const withRead = extendDeep(always, alreadyUnderRead);

  return {
    always: always.pick(IDENTIFYING_FIELDS),
    scopes: { [readScope]: withRead.shape, ...otherScopes },
  };
}
