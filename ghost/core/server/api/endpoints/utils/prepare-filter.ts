import errors from '@tryghost/errors';
import type { Frame } from '@tryghost/api-framework';
import {
  type Condition,
  type Step,
  isCondition,
  listOf,
  parseCondition,
  refine,
} from '../../../lib/filters';

function conditionOf(value: unknown): Condition | undefined {
  if (isCondition(value)) {
    return value;
  }
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new errors.BadRequestError({ message: 'Error parsing filter' });
  }
  return parseCondition(value);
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
