import type { GhostAdapterManager } from '../site-dependencies';
import { read } from './index';

/**
 * Returns Ghost's adapter manager, and throws until boot has registered it.
 *
 * Transitional: exists until every recorded reader receives this instance as an argument.
 * Delete when no reader imports this accessor.
 */
export function getAdapterManager(): GhostAdapterManager {
  return read('adapterManager');
}
