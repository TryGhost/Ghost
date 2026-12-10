import type { PrometheusClient } from '@tryghost/prometheus-metrics';
import type { ConfigInstance } from '../core/shared/config/loader';

let client: PrometheusClient | undefined;

/**
 * Returns Ghost's Prometheus client when `prometheus:enabled` is set, and
 * `null` otherwise. Builds the client from the `prometheus:pushgateway` config
 * and starts it the first time it is called with Prometheus enabled, and
 * returns the same client on every later call in the process.
 *
 * Call it after config has loaded. Boot stops the client on shutdown.
 */
export function providePrometheusClient(): PrometheusClient | null {
  if (!client) {
    // Required on call, so importing bootstrap loads no config and no client.
    const config: ConfigInstance = require('../core/shared/config');
    if (!config.get('prometheus:enabled')) {
      return null;
    }
    const {
      PrometheusClient: Client,
    }: { PrometheusClient: typeof PrometheusClient } = require('@tryghost/prometheus-metrics');
    client = new Client({ pushgateway: config.get('prometheus:pushgateway') });
    client.init();
  }
  return client;
}
