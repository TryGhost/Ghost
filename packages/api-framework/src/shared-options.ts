import { z } from 'zod';
import { validationError } from './errors.ts';
import type Frame from './frame.ts';

const text = z.coerce.string();

const sharedOptions = z.object({
  filter: z.union([z.array(text), text]).nullish(),
});

type SharedOptions = z.output<typeof sharedOptions>;

export type FilterTexts = readonly [string, ...string[]];

export default function parseSharedOptions(frame: Frame): SharedOptions {
  const result = sharedOptions.safeParse(frame.options);
  if (!result.success) {
    throw validationError('options', result.error);
  }
  Object.assign(frame.options, result.data);
  return result.data;
}

export function filterTextsOf({ filter }: SharedOptions): FilterTexts | null {
  if (!filter) {
    return null;
  }
  const [first, ...rest] = typeof filter === 'string' ? [filter] : filter;
  return first === undefined ? null : [first, ...rest];
}
