import isPlainObject from 'lodash/isPlainObject';
import { z } from 'zod';

/**
 * The response without every key missing from its schema, at every depth. The response it is given
 * is never changed, so a cached response can be stripped for each reader: an object or array that
 * loses a key is copied, with its keys in the same order, and everything else is returned as it
 * is. It reads only the schema's structure and never checks a value against it, so a value of
 * another type than the schema declares is kept as it is. Any schema other than an object, array,
 * optional or nullable keeps its value whole.
 */
export function stripToSchema<Value>(value: Value, schema: z.core.$ZodType): Value {
  return strip(value, schema) as Value;
}

function strip(value: unknown, schema: z.core.$ZodType): unknown {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    return strip(value, schema.unwrap());
  }
  if (schema instanceof z.ZodArray && Array.isArray(value)) {
    let copy: unknown[] | undefined;
    value.forEach((item, index) => {
      const stripped = strip(item, schema.element);
      if (stripped !== item) {
        copy ??= [...value];
        copy[index] = stripped;
      }
    });
    return copy ?? value;
  }
  if (schema instanceof z.ZodObject && isPlainObject(value)) {
    return stripObject(value as Record<string, unknown>, schema);
  }
  return value;
}

const removed = Symbol('removed');

function stripObject(object: Record<string, unknown>, schema: z.ZodObject) {
  const { catchall } = schema.def;
  const keys = Object.keys(object);
  let copy: Record<string, unknown> | undefined;

  keys.forEach((key, index) => {
    const value = object[key];
    const field = Object.hasOwn(schema.shape, key) ? schema.shape[key] : undefined;
    let kept: unknown = value;

    if (field) {
      kept = stripValue(value, field);
    } else if (isStrict(schema)) {
      kept = removed;
    } else if (catchall) {
      kept = stripValue(value, catchall);
    }

    if (kept !== value && !copy) {
      copy = {};
      for (const earlier of keys.slice(0, index)) {
        copy[earlier] = object[earlier];
      }
    }
    if (copy && kept !== removed) {
      copy[key] = kept;
    }
  });

  return copy ?? object;
}

// Only an object or array can hold a key to remove
function stripValue(value: unknown, schema: z.core.$ZodType) {
  return typeof value === 'object' && value !== null ? strip(value, schema) : value;
}

function isStrict(schema: z.ZodObject) {
  const { catchall } = schema.def;
  return catchall === undefined || catchall instanceof z.ZodNever;
}
