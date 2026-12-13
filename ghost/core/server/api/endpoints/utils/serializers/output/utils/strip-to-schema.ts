import isPlainObject from 'lodash/isPlainObject';
import mapValues from 'lodash/mapValues';
import { z } from 'zod';

/**
 * Called with the path of each key that a report-only object doesn't declare, such as
 * `tags[].count.posts`.
 */
export type ReportUndeclaredKey = (path: string) => void;

// The catchall that marks an object as report-only
const reported = z.unknown();

/**
 * Returns `record` with every object in it made report-only. The strip keeps a key that a
 * report-only object doesn't declare, and reports it, instead of removing it. A record is
 * report-only for a reader until production shows that it declares every field the reader receives.
 */
export function reportOnly<Schema extends z.ZodType>(record: Schema): Schema {
  let result = reportOnlyRecords.get(record);
  if (!result) {
    result = reporting(record);
    reportOnlyRecords.set(record, result);
  }
  return result as Schema;
}

// One record appears in several places in a response schema, so its report-only version is built
// once and reused
const reportOnlyRecords = new WeakMap<z.core.$ZodType, z.core.$ZodType>();

function reporting(schema: z.core.$ZodType): z.core.$ZodType {
  if (schema instanceof z.ZodOptional) {
    return z.optional(reporting(schema.unwrap()));
  }
  if (schema instanceof z.ZodNullable) {
    return z.nullable(reporting(schema.unwrap()));
  }
  if (schema instanceof z.ZodArray) {
    return z.array(reporting(schema.element));
  }
  if (schema instanceof z.ZodObject && isStrict(schema)) {
    return z.object(mapValues(schema.shape, reporting)).catchall(reported);
  }
  return schema;
}

/**
 * Returns `value` without the keys that a strict object in its schema doesn't declare, at every
 * depth. A report-only object keeps such a key and reports it. A loose object keeps it.
 *
 * - `value` is never changed, so one cached response can be stripped for each reader. An object
 *   or array that loses a key is copied, with its keys in the same order. Everything else is
 *   returned as it is.
 * - Only the schema's structure is used. Values are not validated, so a value of a different type
 *   than the schema declares is kept.
 * - A schema that is not an object, array, optional or nullable keeps its whole value.
 */
export function stripToSchema<Value>(
  value: Value,
  schema: z.core.$ZodType,
  report: ReportUndeclaredKey,
): Value {
  return strip(value, schema, report, '') as Value;
}

function strip(
  value: unknown,
  schema: z.core.$ZodType,
  report: ReportUndeclaredKey,
  at: string,
): unknown {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    return strip(value, schema.unwrap(), report, at);
  }
  if (schema instanceof z.ZodArray && Array.isArray(value)) {
    let copy: unknown[] | undefined;
    value.forEach((item, index) => {
      const stripped = strip(item, schema.element, report, `${at}[]`);
      if (stripped !== item) {
        copy ??= [...value];
        copy[index] = stripped;
      }
    });
    return copy ?? value;
  }
  if (schema instanceof z.ZodObject && isPlainObject(value)) {
    return stripObject(value as Record<string, unknown>, schema, report, at);
  }
  return value;
}

const removed = Symbol('removed');

function stripObject(
  object: Record<string, unknown>,
  schema: z.ZodObject,
  report: ReportUndeclaredKey,
  at: string,
) {
  const { catchall } = schema.def;
  const path = (key: string) => (at ? `${at}.${key}` : key);
  const keys = Object.keys(object);
  let copy: Record<string, unknown> | undefined;

  keys.forEach((key, index) => {
    const value = object[key];
    const field = Object.hasOwn(schema.shape, key) ? schema.shape[key] : undefined;
    let kept: unknown = value;

    if (field) {
      kept = stripValue(value, field, report, path(key));
    } else if (isStrict(schema)) {
      kept = removed;
    } else if (catchall === reported) {
      report(path(key));
    } else if (catchall) {
      kept = stripValue(value, catchall, report, path(key));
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

// Only an object or array can contain a key to remove
function stripValue(
  value: unknown,
  schema: z.core.$ZodType,
  report: ReportUndeclaredKey,
  at: string,
) {
  return typeof value === 'object' && value !== null ? strip(value, schema, report, at) : value;
}

function isStrict(schema: z.ZodObject) {
  const { catchall } = schema.def;
  return catchall === undefined || catchall instanceof z.ZodNever;
}
