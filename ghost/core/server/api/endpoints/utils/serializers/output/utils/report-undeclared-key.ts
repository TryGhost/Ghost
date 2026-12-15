import errors from '@tryghost/errors';
import logging from '@tryghost/logging';
import config from '../../../../../../../shared/config';
import type { Reader } from '../schemas/reader';

const reported = new Set<string>();

/**
 * Reports a field that a report-only record doesn't declare. The field stays in the response.
 * Development and tests throw, so the record is fixed before the field ships. Other environments
 * log each field of each API once per process.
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
