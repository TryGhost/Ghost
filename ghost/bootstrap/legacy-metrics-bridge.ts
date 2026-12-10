/**
 * Legacy metrics bridge.
 *
 * This file exists only because code in `ghost/` still loads
 * `@tryghost/metrics` directly, and that import returns one metrics instance
 * per thread from a global registry instead of receiving the instance
 * composition built. It registers the composed instance in that registry, so
 * direct imports and injected consumers share one instance per thread.
 *
 * Transitional: exists until all Ghost code receives its metrics from bootstrap.
 * Delete when no code in `ghost/` loads `@tryghost/metrics` directly.
 */
import errors from '@tryghost/errors';
// The factory entry point builds no metrics instance and reads no
// configuration on import, unlike `@tryghost/metrics` itself.
import metricsFactory from '@tryghost/metrics/factory';

type Metrics = metricsFactory.GhostMetrics;

// The instance registerLegacyMetrics() registered for this thread. It lives on
// globalThis, which each worker thread has its own of, under a Symbol.for key
// so that a source and a compiled copy of this module in one thread agree on
// it.
const registeredKey = Symbol.for('ghost/bootstrap/legacy-metrics-bridge:registered');
type RegisteredSlot = { [registeredKey]?: Metrics };

/**
 * Returns this thread's metrics instance, building it with `build` the first
 * time and registering it as the one `require('@tryghost/metrics')` returns. A
 * later call returns the same instance without calling `build`, because Ghost
 * boots more than once in one test process.
 *
 * Throws if this thread already has an instance that this bridge did not
 * register: something loaded `@tryghost/metrics` first, and that instance was
 * not built by `build`. Register the instance before anything loads it.
 */
export function registerLegacyMetrics(build: () => Metrics): Metrics {
  const slot = globalThis as RegisteredSlot;
  const existing = metricsFactory.getInstance();
  if (existing) {
    if (existing === slot[registeredKey]) {
      return existing;
    }
    throw new errors.IncorrectUsageError({
      message:
        'Something loaded @tryghost/metrics before boot provided metrics, so this thread already has a metrics instance that was not built by bootstrap. Provide metrics before anything loads @tryghost/metrics.',
    });
  }

  const metrics = metricsFactory.setInstance(build());
  slot[registeredKey] = metrics;
  return metrics;
}
