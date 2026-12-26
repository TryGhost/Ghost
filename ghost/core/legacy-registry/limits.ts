import type { SiteDependencies } from '../site-dependencies';
import { read } from './index';

/**
 * Returns Ghost's limit service, and throws until boot has registered it in
 * the shared phase. Call it when checking a limit, not when a file loads.
 *
 * Transitional: exists until every recorded reader receives this instance as an argument.
 * Delete when no reader imports this accessor.
 */
export function getLimitService(): SiteDependencies['limits'] {
  return read('limits');
}
