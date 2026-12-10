import _ from 'lodash';
import { z } from 'zod';
import type { Capability } from '../../../../../../auth/policy/capabilities';
import { isFinerScope } from '../../../../../../auth/policy/scopes';
import { holds, type Reader } from './reader';

/** What each scope key adds to a record: the fields it adds, each with its record. */
export type FieldsByScope = { readonly [scope: Capability]: z.ZodRawShape };

/**
 * A record in groups. `always` comes with whatever gives the reader the record, such as the
 * route's scope or the post holding it, and each key in `scopes` adds its group. A field or
 * relation in no group reaches no reader, so a relation added to a contract stays hidden until a
 * group names it.
 */
export interface ScopeGroups {
  always: z.ZodObject;
  scopes: FieldsByScope;
}

/**
 * The keys a reader needs for a key's group. A finer scope sits on top of its resource's read, so
 * where the table also has that read, as when a post holds the resource, the group needs both.
 * Elsewhere whatever gives the reader the record, such as the route's scope, is its base.
 */
function requiredScopes(scope: Capability, scopes: FieldsByScope): Capability[] {
  const readScope: Capability = `${scope.split(':')[0]}:read`;
  const needsRead = isFinerScope(scope) && Object.hasOwn(scopes, readScope);

  return needsRead ? [readScope, scope] : [scope];
}

/**
 * The record a reader receives: its `always` group, extended with the group of each key it holds.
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

function extendDeep(schema: z.ZodObject, fields: z.ZodRawShape): z.ZodObject {
  return schema.extend(
    _.mapValues(fields, (field, key) => {
      const existing = schema.shape[key];
      const bothObjects = existing instanceof z.ZodObject && field instanceof z.ZodObject;

      return bothObjects ? extendDeep(existing, field.shape) : field;
    }),
  );
}

// What a post gives of a resource it holds, such as a tag or tier: enough to name and link to it
const IDENTIFYING_FIELDS = { id: true, name: true, slug: true } as const;

/**
 * A related record as a post holds it: its identifying fields come with the post, the rest of its
 * `always` group with `readScope`, and each of its other groups with its own key.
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
