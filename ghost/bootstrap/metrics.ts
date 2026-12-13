import type metricsFactory from '@tryghost/metrics/factory';
import { registerLegacyMetrics } from './legacy-metrics-bridge';

/**
 * Returns this thread's metrics instance, built by Foundation from
 * `ghost/loggingrc.js`, as `provideLogger()` builds the logger, the first time
 * and the same instance on every later call.
 *
 * Call it after config has loaded and before anything loads
 * `@tryghost/metrics`: direct imports then share this instance, and it throws
 * if one of them built its own first.
 */
export function provideMetrics(): metricsFactory.GhostMetrics {
  // Transitional: exists until all Ghost code receives its metrics from bootstrap.
  // Delete when no code in `ghost/` loads `@tryghost/metrics` directly; keep the
  // construction in provideMetrics() and remove only its legacy registration.
  return registerLegacyMetrics(() => {
    const { createMetrics } = require('#foundation/metrics');
    return createMetrics(require('../loggingrc'));
  });
}
