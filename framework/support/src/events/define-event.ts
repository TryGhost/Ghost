import errors from '@tryghost/errors';
import type { z } from 'zod';
import type { HasOpaque } from './opaque.ts';

/**
 * Schema-backed descriptor for an event carried on `EventBus`.
 */
export interface EventDefinition<
  Name extends string = string,
  Schema extends z.ZodType = z.ZodType,
  Transactional extends boolean = boolean,
> {
  readonly name: Name;
  readonly schema: Schema;
  readonly transactional: Transactional;
}

/**
 * Payload type inferred from an event definition's Zod schema.
 */
export type EventPayload<E extends EventDefinition> = z.infer<E['schema']>;

/**
 * Subscriber callback signature for an event definition.
 */
export type EventHandler<E extends EventDefinition> = (
  payload: EventPayload<E>,
) => Promise<void> | void;

/**
 * Resolves to `E` when the event's payload contains no `opaque()` fields and
 * `never` otherwise, allowing stored or deferred routes to reject non-serializable
 * events at compile time while preserving generic type inference on `E`.
 */
export type SerializableEvent<E extends EventDefinition> = E &
  (HasOpaque<EventPayload<E>> extends true ? never : unknown);

/**
 * Defines a typed event from a unique name and a Zod schema.
 */
export function defineEvent<
  const Name extends string,
  Schema extends z.ZodType,
  const Transactional extends boolean = false,
>(definition: {
  readonly name: Name;
  readonly schema: Schema;
  readonly transactional?: Transactional;
}): EventDefinition<Name, Schema, Transactional> {
  if (definition.name.trim().length === 0) {
    throw new errors.IncorrectUsageError({
      message: 'Event name must be a non-empty string',
    });
  }

  return Object.freeze({
    name: definition.name,
    schema: definition.schema,
    transactional: (definition.transactional ?? false) as Transactional,
  });
}
