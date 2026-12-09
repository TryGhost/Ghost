// Composes metrics in a fresh process the way boot does, through bootstrap
// after config and the logger, then reports what the legacy import and the
// tracer got, beside an instance built the way `@tryghost/metrics` builds its
// own. Run from ghost/ with `--conditions=source --import=tsx`; pass
// `transport` to configure an Elasticsearch metrics transport, and `early` to
// load @tryghost/metrics before bootstrap provides it, as an early import would.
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
  const config = ghostRequire('./core/shared/config');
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

  // What `require('@tryghost/metrics')` built before bootstrap provided it:
  // the same class, from the `loggingrc` beside the process root.
  const { getProcessRoot } = ghostRequire('@tryghost/root-utils');
  const reference = new metricsFactory.GhostMetrics(
    ghostRequire(path.join(getProcessRoot(), 'loggingrc')),
  );

  process.stdout.write(
    JSON.stringify({
      builtBeforeBoot,
      repeated,
      legacyIsProvided: ghostRequire('@tryghost/metrics') === metrics,
      tracerShipped: shipped.map((entry) => (entry as { name: string }).name),
      provided: describeMetrics(metrics),
      reference: describeMetrics(reference),
    }),
  );
}

main().catch((error: unknown) => {
  process.stderr.write(String(error instanceof Error ? error.stack : error));
  process.exitCode = 1;
});
