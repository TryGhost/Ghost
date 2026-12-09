import path from 'node:path';
import type metricsFactory from '@tryghost/metrics/factory';
import { getProcessRoot } from '@tryghost/root-utils';
import { registerLegacyMetrics } from './legacy-metrics-bridge';

/**
 * The options `@tryghost/metrics` 3.8.0's main entry point builds its
 * instance from, found the same way: the `loggingrc` in the process root (the
 * nearest directory with a `package.json` at or above the working directory, or its
 * `current` link), or none if that cannot be found or fails to load. When
 * Ghost starts from `ghost/` or an install whose `current` link points at it,
 * that is `ghost/loggingrc.js`.
 */
function loadMetricsOptions(): metricsFactory.GhostMetricsOptions {
  try {
    const root = getProcessRoot();
    // The package joins an undefined root, which throws and lands in the catch.
    if (root === undefined) {
      return {};
    }
    return require(path.join(root, 'loggingrc'));
  } catch {
    return {};
  }
}

/**
 * Returns this thread's metrics instance, built by Foundation from the process
 * root's `loggingrc` the first time and the same instance on every later call.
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
    // Outside the try, so invalid metrics options still fail boot.
    return createMetrics(loadMetricsOptions());
  });
}
