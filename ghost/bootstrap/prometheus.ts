import type { PrometheusClient } from '@tryghost/prometheus-metrics';
import type { ConfigInstance } from '../core/shared/config/loader';

// The client lives on globalThis, which each worker thread has its own of,
// under a Symbol.for key, so that a source and a compiled copy of this module
// in one thread return the same client and register its metrics once.
const clientKey = Symbol.for('ghost/bootstrap/prometheus:client');
type ClientSlot = { [clientKey]?: PrometheusClient };

/**
 * Returns Ghost's Prometheus client when `prometheus:enabled` is set, and
 * `null` when it is not. It reads the flag on every call. The first call with
 * the flag set builds the client from `prometheus:pushgateway` and starts it,
 * and every later call with the flag set returns that same client.
 *
 * Call it after config has loaded. Boot stops the client when the server shuts down.
 */
export function providePrometheusClient(): PrometheusClient | null {
  // Required on call, so importing bootstrap loads no config and no client.
  const config: ConfigInstance = require('../core/shared/config');
  if (!config.get('prometheus:enabled')) {
    return null;
  }
  const slot = globalThis as ClientSlot;
  if (!slot[clientKey]) {
    const {
      PrometheusClient: Client,
    }: { PrometheusClient: typeof PrometheusClient } = require('@tryghost/prometheus-metrics');
    const pushgateway = config.get('prometheus:pushgateway');
    // The client takes `enabled` as required, where a block without it has
    // always meant no pushing, and `interval` as a number, where a quoted one
    // has always reached setInterval, which reads it as a number.
    const client = new Client({
      pushgateway: pushgateway && {
        ...pushgateway,
        enabled: pushgateway.enabled ?? false,
        interval: pushgateway.interval === undefined ? undefined : Number(pushgateway.interval),
      },
    });
    client.init();
    slot[clientKey] = client;
  }
  return slot[clientKey];
}
