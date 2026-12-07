import errors from '@tryghost/errors';
import type { Frame } from '@tryghost/api-framework';
import {
  type Condition,
  type Step,
  builder,
  filterError,
  isCondition,
  listOf,
  parseCondition,
  refine,
} from '../../../lib/filters';

function isText(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function conditionOf(value: unknown): Condition | undefined {
  if (isCondition(value)) {
    return value;
  }
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'string') {
    return parseCondition(value);
  }
  if (Array.isArray(value) && value.every(isText)) {
    const [first, ...rest] = value.map((text) => parseCondition(text));
    if (first) {
      return builder.or(first, ...rest);
    }
  }
  throw filterError(errors.BadRequestError, {
    code: 'FILTER_NOT_TEXT',
    message: 'Error parsing filter',
  });
}

export function prepareFilter(transforms: Step | readonly Step[], frame: Frame): void {
  const condition = conditionOf(frame.options.filter);
  const refined =
    listOf(transforms).length > 0
      ? refine(condition, transforms, { context: frame.options.context })
      : condition;
  if (refined) {
    frame.options.filter = refined;
  } else {
    delete frame.options.filter;
  }
}
