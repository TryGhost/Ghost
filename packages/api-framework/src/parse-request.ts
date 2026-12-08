import type { MethodSchemas } from './define-method.ts';
import { validationError } from './errors.ts';
import type Frame from './frame.ts';

/** Parses request channels before any schema-aware callback or cache lookup. */
export default async function parseRequest(schemas: MethodSchemas, frame: Frame) {
  // A Frame may be reused by internal callers. Never retain an earlier parse.
  Reflect.deleteProperty(frame, 'validated');
  const validated: { options?: unknown; body?: unknown } = {};

  for (const channel of ['options', 'body'] as const) {
    const schema = schemas[channel];
    if (!schema) {
      continue;
    }

    let input = frame.original.body;
    if (channel === 'options') {
      input = {
        ...frame.original.query,
        ...frame.original.params,
        ...frame.original.options,
      };
      delete input.context;
    }

    const result = await schema.safeParseAsync(input);
    if (!result.success) {
      throw validationError(channel, result.error);
    }
    validated[channel] = result.data;
  }

  Object.defineProperty(frame, 'validated', {
    value: Object.freeze(validated),
    enumerable: true,
    configurable: true,
    writable: false,
  });
  return validated;
}
