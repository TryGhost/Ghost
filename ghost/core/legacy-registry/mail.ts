import type { SiteDependencies } from '../site-dependencies';
import { read } from './index';

/**
 * Returns Ghost's sender policy, and throws until boot has registered the mail
 * module in the shared phase. Call it when sending or validating an address,
 * not when a file loads.
 *
 * Transitional: exists until every recorded reader receives this instance as an argument.
 * Delete when no reader imports this accessor.
 */
export function getSenderPolicy(): SiteDependencies['mail']['senderPolicy'] {
  return read('mail').senderPolicy;
}
