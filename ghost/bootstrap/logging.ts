import type loggingFactory from '@tryghost/logging/factory';
import { registerLegacyLogger } from './legacy-logging-bridge';

/**
 * Returns this thread's logger, built by Foundation from `ghost/loggingrc.js`
 * the first time and the same logger on every later call.
 *
 * Call it after config has loaded and before anything loads
 * `@tryghost/logging`: direct imports then share this logger, and it throws if
 * one of them built its own first.
 */
export function provideLogger(): loggingFactory.GhostLogger {
  // Transitional: exists until all Ghost code receives its logger from bootstrap.
  // Delete when no code in `ghost/` loads `@tryghost/logging` directly; keep the
  // logger construction in provideLogger() and remove only its legacy registration.
  return registerLegacyLogger(() => {
    const { createLogger } = require('#foundation/logging');
    return createLogger(require('../loggingrc'));
  });
}
