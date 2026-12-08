import type { FilterTexts, Frame } from '@tryghost/api-framework';
import {
  type Condition,
  type Step,
  builder,
  listOf,
  parseCondition,
  refine,
} from '../../../lib/filters';

function conditionOf([first, ...rest]: FilterTexts): Condition {
  return builder.or(parseCondition(first), ...rest.map((text) => parseCondition(text)));
}

export function prepareFilter(
  transforms: Step | readonly Step[],
  frame: Frame,
  texts: FilterTexts | null,
): void {
  const condition = texts ? conditionOf(texts) : undefined;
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
