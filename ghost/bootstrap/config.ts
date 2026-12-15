import type { ConfigInstance } from '../core/shared/config/loader';

/**
 * Returns Ghost's config, loaded the first time anything asks for it. It is
 * the instance a direct import of `core/shared/config` returns, so code that
 * receives config and code that imports it read and change one object.
 *
 * Call it before `provideLogger()`: `ghost/loggingrc.js` reads config.
 */
export function provideConfig(): ConfigInstance {
  // Required on call, so importing bootstrap loads no config.
  return require('../core/shared/config');
}
