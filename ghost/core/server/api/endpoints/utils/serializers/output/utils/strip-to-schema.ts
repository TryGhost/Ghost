import isPlainObject from 'lodash/isPlainObject';
import { z } from 'zod';

/**
 * Removes from a serialised response, in place, every key missing from its schema, at every depth.
 * It reads only the schema's structure and never checks a value against it, so a value of another
 * type than the schema declares is kept as it is. Any schema other than an object, array, optional
 * or nullable keeps its value whole.
 */
export function stripToSchema(value: unknown, schema: z.core.$ZodType): void {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    stripToSchema(value, schema.unwrap());
  } else if (schema instanceof z.ZodArray) {
    if (Array.isArray(value)) {
      for (const item of value) {
        stripToSchema(item, schema.element);
      }
    }
  } else if (schema instanceof z.ZodObject && isPlainObject(value)) {
    stripObject(value as Record<string, unknown>, schema);
  }
}

function stripObject(object: Record<string, unknown>, schema: z.ZodObject) {
  const { catchall } = schema.def;
  const keepsOtherKeys = catchall !== undefined && !(catchall instanceof z.ZodNever);

  for (const key of Object.keys(object)) {
    const field = Object.hasOwn(schema.shape, key) ? schema.shape[key] : undefined;

    if (field) {
      stripToSchema(object[key], field);
    } else if (keepsOtherKeys) {
      stripToSchema(object[key], catchall);
    } else {
      delete object[key];
    }
  }
}
