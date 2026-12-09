import type { GhostAuth } from '../server/auth/better-auth';
import { read } from './index';

/**
 * Returns Better Auth's instance, and throws until boot has registered it,
 * which it does only under `auth:engine: better-auth`. Call it after boot, not
 * when a file loads.
 *
 * Transitional: exists until every recorded reader receives this instance as an argument.
 * Delete when no reader imports this accessor.
 */
export function getBetterAuth(): GhostAuth {
  return read('betterAuth');
}
