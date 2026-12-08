import _ from 'lodash';
import { z } from 'zod';
import { validationError } from './errors.ts';
import type Frame from './frame.ts';
import type { ControllerMethod } from './pipeline.ts';

function asText(value: unknown) {
  try {
    return _.toString(value);
  } catch {
    return value;
  }
}

const textOf = <Schema extends z.ZodType>(schema: Schema) => z.preprocess(asText, schema);
const text = textOf(z.string());
const listOr = <Item extends z.ZodType>(item: Item) => z.union([z.array(item).nonempty(), item]);
const count = z
  .string()
  .regex(/^\d+$/)
  .transform((digits) => Math.min(Number(digits), Number.MAX_SAFE_INTEGER));

const sharedOptions = z.object({
  filter: z.union([z.array(text), text]).nullish(),
  page: textOf(count).exactOptional(),
  limit: textOf(z.union([z.literal('all'), count])).exactOptional(),
});

const checkedOptions = sharedOptions.extend({
  id: textOf(z.union([z.literal('me'), z.hex().length(24)])).exactOptional(),
  columns: listOr(textOf(z.string().regex(/^[\w, ]+$/))).exactOptional(),
  order: listOr(textOf(z.string().regex(/^[a-z0-9_,. ]+$/i))).exactOptional(),
  uuid: textOf(z.guid()).exactOptional(),
  slug: textOf(z.string().regex(/^[a-z0-9\-_]+$/)).exactOptional(),
  name: text.nullish(),
  email: textOf(z.email({ pattern: z.regexes.unicodeEmail })).exactOptional(),
});

const filterOption = sharedOptions.pick({ filter: true });
const sharedData = checkedOptions.omit({ filter: true });
const METHODS_WITH_SHARED_DATA = ['browse', 'read', 'publish'];

type SharedOptions = z.output<typeof filterOption>;

export type FilterTexts = readonly [string, ...string[]];

function parse<Schema extends z.ZodType>(
  schema: Schema,
  channel: 'options' | 'data',
  values: object,
): z.output<Schema> {
  const result = schema.safeParse({ ...values });
  if (!result.success) {
    throw validationError(channel, result.error);
  }
  return result.data;
}

export default function parseSharedOptions(
  frame: Frame,
  method?: Pick<ControllerMethod, 'schema' | 'validation'>,
): SharedOptions {
  const checked = method && !method.schema && typeof method.validation !== 'function';
  const schema = !method ? filterOption : checked ? checkedOptions : sharedOptions;
  const options = parse(schema, 'options', frame.options);
  if (checked && METHODS_WITH_SHARED_DATA.includes(String(frame.method))) {
    parse(sharedData, 'data', frame.data);
  }
  if ('filter' in options) {
    frame.options.filter = options.filter;
  }
  return options;
}

export function filterTextsOf({ filter }: SharedOptions): FilterTexts | null {
  if (!filter) {
    return null;
  }
  const [first, ...rest] = typeof filter === 'string' ? [filter] : filter;
  return first === undefined ? null : [first, ...rest];
}
