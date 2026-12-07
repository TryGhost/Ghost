import type { GhostAdapterManager } from '../site-dependencies';
import { read } from './index';

/**
 * Returns Ghost's adapter manager, and throws until boot has registered it.
 *
 * Transitional: only the files listed against this accessor in
 * `.dependency-cruiser-known-violations.json` may import it. Code that can take
 * arguments receives `adapterManager` from boot instead.
 */
export function getAdapterManager(): GhostAdapterManager {
  return read('adapterManager');
}
