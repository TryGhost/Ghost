import { z } from 'zod';
import type { Capability } from '../../../../../../auth/policy/capabilities';
import { isFinerScope } from '../../../../../../auth/policy/scopes';
import { holds, type Reader } from './reader';

/** What each scope key adds to a record: the fields it adds, each with its record. */
export type ScopeTable = { readonly [key: Capability]: z.ZodRawShape };

/**
 * A record in groups. `own` comes with whatever gives the reader the record, such as the route's
 * scope or the post holding it, and each key in `scopes` adds its group. A field or relation in no
 * group reaches no reader, so a relation added to a contract stays hidden until a group names it.
 */
export interface Groups {
  own: z.ZodObject;
  scopes: ScopeTable;
}

/**
 * The keys a reader needs for a key's group. A finer scope sits on top of its resource's read, so
 * where the table also has that read, as when a post holds the resource, the group needs both.
 * Elsewhere whatever gives the reader the record, such as the route's scope, is its base.
 */
function keysFor(key: Capability, scopes: ScopeTable): Capability[] {
  const read: Capability = `${key.split(':')[0]}:read`;

  return isFinerScope(key) && Object.hasOwn(scopes, read) ? [read, key] : [key];
}

/**
 * The record a reader receives: its own group, extended with the group of each key it holds.
 * Where two groups add the same object, such as a newsletter's `count`, its fields are merged.
 */
export function withScopes(reader: Reader, { own, scopes }: Groups): z.ZodObject {
  return Object.entries(scopes)
    .filter(([key]) => keysFor(key as Capability, scopes).every((needed) => holds(reader, needed)))
    .reduce((record, [, added]) => record.extend(merged(record.shape, added)), own);
}

function merged(shape: z.ZodRawShape, added: z.ZodRawShape): z.ZodRawShape {
  return Object.fromEntries(
    Object.entries(added).map(([key, field]) => {
      const existing = shape[key];
      return [
        key,
        existing instanceof z.ZodObject && field instanceof z.ZodObject
          ? existing.extend(merged(existing.shape, field.shape))
          : field,
      ];
    }),
  );
}
