import type { SiteDependencies } from '../site-dependencies';
import { read } from './index';

/**
 * Returns Ghost's sender policy, and throws until boot has registered the mail
 * module in the shared phase. Call it when sending or validating an address,
 * not when a file loads.
 *
 * Transitional: only the files listed against this accessor in
 * `.dependency-cruiser-known-violations.json` may import it. A `defineService`
 * root receives `mail` from boot instead.
 */
export function getSenderPolicy(): SiteDependencies['mail']['senderPolicy'] {
  return read('mail').senderPolicy;
}
