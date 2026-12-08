import errors from '@tryghost/errors';
import type { z } from 'zod';

/**
 * Schema-backed descriptor for an event carried on `EventBus`.
 */
export interface EventDefinition<
  Name extends string = string,
  Schema extends z.ZodType = z.ZodType,
> {
  readonly name: Name;
  readonly schema: Schema;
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
 * Defines a typed event from a unique name and a Zod schema.
 */
export function defineEvent<const Name extends string, Schema extends z.ZodType>(definition: {
  readonly name: Name;
  readonly schema: Schema;
}): EventDefinition<Name, Schema> {
  if (definition.name.trim().length === 0) {
    throw new errors.IncorrectUsageError({
      message: 'Event name must be a non-empty string',
    });
  }

  return Object.freeze({
    name: definition.name,
    schema: definition.schema,
  });
}
