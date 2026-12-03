import errors from '@tryghost/errors';
import logging from '@tryghost/logging';
import config from '../../../../../../../shared/config';
import type { Reader } from '../schemas/reader';

const reported = new Set<string>();

/**
 * Reports a field a report-only record is missing, which the response keeps. Tests throw, so any
 * test that receives the field fails; elsewhere each field is logged once per process.
 */
export function reportUndeclaredKey(reader: Reader, path: string): void {
  const message = `The ${reader.api} API response field ${path} is missing from its record`;

  if (config.get('env').startsWith('testing')) {
    throw new errors.IncorrectUsageError({ message });
  }

  const id = `${reader.api} ${path}`;
  if (!reported.has(id)) {
    reported.add(id);
    logging.warn(message);
  }
}
