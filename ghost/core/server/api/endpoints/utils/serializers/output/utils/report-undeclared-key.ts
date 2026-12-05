import errors from '@tryghost/errors';
import logging from '@tryghost/logging';
import config from '../../../../../../../shared/config';
import type { Reader } from '../schemas/reader';

const reported = new Set<string>();

/**
 * Reports a field a report-only record is missing, which the response keeps. Development and tests
 * throw, so the record is fixed before the field ships; any other environment logs each field once
 * per process.
 */
export function reportUndeclaredKey(reader: Reader, path: string): void {
  const message = `The ${reader.api} API response field ${path} is missing from its record`;
  const env: string = config.get('env');

  if (env === 'development' || env.startsWith('testing')) {
    throw new errors.IncorrectUsageError({ message });
  }

  const id = `${reader.api} ${path}`;
  if (!reported.has(id)) {
    reported.add(id);
    logging.warn(message);
  }
}
