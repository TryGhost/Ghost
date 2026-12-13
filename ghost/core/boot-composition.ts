// The object bootstrap passes core/boot.js. Type-only: importing this file
// loads nothing. It is apart from site-dependencies.ts, which every service
// root imports, because it names types only boot needs, such as Better Auth's.
import type { Logger } from '#foundation/logging';
import type { Metrics } from '#foundation/metrics';
import type { PrometheusClient } from '@tryghost/prometheus-metrics';
import type { GhostAuth } from '../shared/better-auth';
import type { ConfigInstance } from './shared/config/loader';
import type { GhostAdapterManager, SharedDependencies } from './site-dependencies';

/**
 * The one object bootstrap passes `core/boot.js`. Each member builds or returns
 * one thing, and boot calls it at the phase where that becomes valid: the
 * logger only after config has loaded, for example. Functions rather than
 * built instances, so bootstrap builds nothing before boot asks. The object
 * goes no further than `core/boot.js`.
 */
export interface BootComposition {
  /** Returns Ghost's config, the instance a direct import returns. Boot calls it first. */
  provideConfig(): ConfigInstance;
  /** Returns this thread's logger. Boot calls it straight after config. */
  provideLogger(): Logger;
  /** Returns this thread's metrics instance. Boot calls it straight after the logger. */
  provideMetrics(): Metrics;
  /** Returns Ghost's adapter manager. Boot calls it in step 0, after metrics, and validates it later. */
  provideAdapterManager(): GhostAdapterManager;
  /**
   * Returns the Prometheus client when `prometheus:enabled` is set, and `null`
   * otherwise. Boot calls it in step 1, after Sentry, and stops the client when the server shuts down.
   */
  providePrometheusClient(): PrometheusClient | null;
  /**
   * Starts the shared modules and returns their public interfaces. Boot calls
   * it in initCore, before settings, and on each later boot in the process.
   */
  startShared(): Promise<SharedDependencies>;
  /**
   * Starts Better Auth and returns its instance. Boot calls it in initCore,
   * after settings and only under `auth:engine: better-auth`, and registers
   * the instance with the legacy registry. Every call returns the same instance.
   */
  startBetterAuth(): Promise<GhostAuth>;
}
