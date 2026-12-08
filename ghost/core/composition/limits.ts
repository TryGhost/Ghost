import type { SiteDependencies } from '../site-dependencies';
import { read } from './index';

/**
 * Returns Ghost's limit service, and throws until boot has registered it in
 * the shared phase. Call it when checking a limit, not when a file loads.
 *
 * Transitional: only the files listed against this accessor in
 * `.dependency-cruiser-known-violations.json` may import it. A `defineService`
 * root receives `limits` from boot instead.
 */
export function getLimitService(): SiteDependencies['limits'] {
  return read('limits');
}
