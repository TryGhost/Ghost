import errors from '@tryghost/errors';
import type { Frame } from '@tryghost/api-framework';
import { isCondition, parseCondition } from '../../../../../lib/filters';

module.exports = function all(_apiConfig: unknown, frame: Frame) {
  const { filter } = frame.options;
  if (isCondition(filter)) {
    return;
  }
  if (filter === undefined || filter === null || filter === '') {
    delete frame.options.filter;
    return;
  }
  if (typeof filter !== 'string') {
    throw new errors.BadRequestError({ message: 'Error parsing filter' });
  }
  frame.options.filter = parseCondition(filter);
};
