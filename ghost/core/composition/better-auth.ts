import type { GhostAuth } from '../server/auth/better-auth';
import { read } from './index';

/**
 * Returns Better Auth's instance, and throws until boot has registered it,
 * which it does only under `auth:engine: better-auth`. Call it when handling a
 * request, not when a file loads.
 *
 * Transitional: only the files listed against this accessor in
 * `.dependency-cruiser-known-violations.json` may import it.
 */
export function getBetterAuth(): GhostAuth {
  return read('betterAuth');
}
