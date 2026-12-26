// The factory entry point builds no metrics instance and reads no
// configuration on import, unlike `@tryghost/metrics` itself.
import metricsFactory from '@tryghost/metrics/factory.js';

const { GhostMetrics } = metricsFactory;

export type Metrics = metricsFactory.GhostMetrics;
export type MetricsOptions = metricsFactory.GhostMetricsOptions;

/** Builds a metrics instance from `options`. Each call builds a new one. */
export function createMetrics(options: MetricsOptions): Metrics {
  return new GhostMetrics(options);
}
