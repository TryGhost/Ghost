// Calls bootstrap's Prometheus provider in a fresh process, as boot does after
// config has loaded, and reports what each call returned. Run with
// `--conditions=source` and tsx's loader. It turns `prometheus:enabled` off and
// on between calls, then loads a second copy of the provider module, as a
// compiled copy of bootstrap would be, and calls it with the flag set.
import { createRequire } from 'node:module';
import path from 'node:path';
import type { PrometheusClient } from '@tryghost/prometheus-metrics';

const ghostRoot = path.join(__dirname, '../../..');
const ghostRequire = createRequire(path.join(ghostRoot, 'index.js'));

// As boot does, config comes from bootstrap before any provider runs.
const config = ghostRequire('./bootstrap/config').provideConfig();
const providerPath = ghostRequire.resolve('./bootstrap/prometheus');
const { providePrometheusClient } = ghostRequire(providerPath);

const pushgateway = { enabled: false, url: 'http://pushgateway.test:9091', jobName: 'ghost-test' };
config.set('prometheus:pushgateway', pushgateway);

const clients: PrometheusClient[] = [];
// What one call returned: null, or the index of the client it returned.
function call(provide: () => PrometheusClient | null, enabled: boolean) {
  config.set('prometheus:enabled', enabled);
  const client = provide();
  if (!client) {
    return null;
  }
  if (!clients.includes(client)) {
    clients.push(client);
  }
  return clients.indexOf(client);
}

const order = process.argv[2];
const calls =
  order === 'on-then-off'
    ? [true, false, true].map((enabled) => call(providePrometheusClient, enabled))
    : [false, true, true].map((enabled) => call(providePrometheusClient, enabled));

const registry = clients[0].client.register;
const metricsBefore = registry.getMetricsAsArray().length;

// A second copy of the module, with its own module scope.
delete ghostRequire.cache[providerPath];
const secondCopy = ghostRequire(providerPath).providePrometheusClient;
let secondCopyError: string | null = null;
let secondCopyCall: number | null = null;
try {
  secondCopyCall = call(secondCopy, true);
} catch (error) {
  secondCopyError = (error as Error).message;
}

const first = clients[0] as unknown as { config: unknown };
const result = {
  calls,
  secondCopyCall,
  secondCopyError,
  secondCopyIsNewModule: secondCopy !== providePrometheusClient,
  metricsRegisteredAgain: registry.getMetricsAsArray().length !== metricsBefore,
  config: first.config,
  defaultMetricsRegistered: Boolean(registry.getSingleMetric('ghost_process_cpu_user_seconds_total')),
};
clients.forEach((client) => client.stop());
process.stdout.write(`${JSON.stringify(result)}\n`);
