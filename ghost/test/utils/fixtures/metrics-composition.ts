// Composes metrics in a fresh process the way boot does, through bootstrap
// after config and the logger, then reports how the instance is configured and
// what the legacy import and the tracer got. Run with `--conditions=source` and
// tsx's loader, from ghost/, from an install directory whose `current` link
// points at it, or from another package root whose `package.json` has a valid
// version, which Ghost's version check needs. Bootstrap builds metrics from
// ghost/loggingrc.js wherever it runs. Pass `reference` to do what boot did
// before bootstrap provided metrics instead: load @tryghost/metrics after the
// logger and let it build its own instance from the process root's
// `loggingrc`; `transport` to configure an Elasticsearch metrics
// transport in Ghost's config; and `early` to load @tryghost/metrics before
// bootstrap provides it, as an early import would.
import { createRequire } from 'node:module';
import path from 'node:path';
import type { GhostMetrics } from '@tryghost/metrics';

const ghostRoot = path.join(__dirname, '../../..');
// Loads modules as boot does, from Ghost's own root.
const ghostRequire = createRequire(path.join(ghostRoot, 'index.js'));

/** The configuration an instance was built with. */
function describeMetrics(metrics: GhostMetrics) {
  return {
    domain: metrics.domain,
    mode: metrics.mode,
    elasticsearch: metrics.elasticsearch,
    transports: metrics.transports,
    shippers: Object.keys(metrics.shippers),
    metadata: metrics.metadata,
    sampleRate: metrics.sampleRate,
    sampleRates: { ...metrics.sampleRates },
    batch: metrics.batch,
  };
}

async function main() {
  const metricsFactory = ghostRequire('@tryghost/metrics/factory');
  const early = process.argv.includes('early') ? ghostRequire('@tryghost/metrics') : undefined;
  // ghost/index.js imports bootstrap before it boots, so importing it must not
  // load @tryghost/metrics either.
  ghostRequire('./bootstrap');
  const builtBeforeBoot = metricsFactory.getInstance() !== undefined;

  // Step 0 of core/boot.js, with the composition bootstrap passes it
  const config = ghostRequire('./bootstrap/config').provideConfig();
  if (process.argv.includes('transport')) {
    // Before loggingrc loads, which reads config once.
    config.set('logging:elasticsearch', { host: 'http://127.0.0.1:9', username: 'metrics' });
    config.set('logging:metrics', {
      transports: ['elasticsearch'],
      sampleRate: 0.5,
      sampleRates: { 'ghost-spans': 1 },
      batch: { size: 10 },
    });
    config.set('hostSettings:siteId', 'site-1');
  }
  const { provideLogger } = ghostRequire('./bootstrap/logging');
  const { provideMetrics } = ghostRequire('./bootstrap/metrics');
  provideLogger();
  if (process.argv.includes('reference')) {
    process.stdout.write(JSON.stringify({ provided: describeMetrics(ghostRequire('@tryghost/metrics')) }));
    return;
  }
  if (early !== undefined) {
    try {
      provideMetrics();
    } catch (error) {
      process.stdout.write(
        JSON.stringify({
          builtBeforeBoot,
          rejectedEarly: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
          legacyStillEarly: ghostRequire('@tryghost/metrics') === early,
        }),
      );
      return;
    }
  }
  const metrics: GhostMetrics = provideMetrics();
  // The test harness boots Ghost several times in one process.
  const repeated = provideMetrics() === metrics;

  // A span from Ghost's tracer, which loads @tryghost/metrics directly.
  const shipped: unknown[] = [];
  metrics.metric = async (name: string, value: unknown) => {
    shipped.push({ name, value });
    return null;
  };
  const { tracer } = ghostRequire('./core/server/lib/tracing');
  await tracer.track('composition.check', async () => {});
  await new Promise((resolve) => {
    setImmediate(resolve);
  });

  process.stdout.write(
    JSON.stringify({
      builtBeforeBoot,
      repeated,
      legacyIsProvided: ghostRequire('@tryghost/metrics') === metrics,
      tracerShipped: shipped.map((entry) => (entry as { name: string }).name),
      provided: describeMetrics(metrics),
    }),
  );
}

main().catch((error: unknown) => {
  process.stderr.write(String(error instanceof Error ? error.stack : error));
  process.exitCode = 1;
});
