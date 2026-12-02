// Composes logging in a fresh process the way step 0 of core/boot.js does, then
// reports what the legacy import, metrics and the export requests service got.
// Run from ghost/ with `--conditions=source --import=tsx`; pass `early` to load
// @tryghost/logging before boot provides the logger, as an early import would.
const ghostRoot = require('node:path').join(__dirname, '../../..');
const ghostRequire = require('node:module').createRequire(require.resolve(`${ghostRoot}/index.js`));

async function main() {
  const loggingFactory = ghostRequire('@tryghost/logging/factory');
  const early = process.argv.includes('early') ? ghostRequire('@tryghost/logging') : undefined;
  const builtBeforeBoot = loggingFactory.getInstance() !== undefined;

  // Step 0 of core/boot.js
  ghostRequire('./core/shared/config');
  const { provideLogger } = ghostRequire('#foundation/logging');
  const logging = provideLogger(ghostRequire('./loggingrc'));
  const metrics = ghostRequire('@tryghost/metrics');

  const config = ghostRequire('./core/shared/config');
  config.set('hostSettings:export:webhookUrl', 'https://export.example/');
  config.set('hostSettings:export:webhookSecret', '');
  const errors = [];
  logging.error = (message) => errors.push(message);
  const exportRequests = ghostRequire('./core/server/services/export-requests').default;
  await exportRequests.init();
  await exportRequests.service
    .requestExport({ components: { content: true }, requestedByUserId: '1' })
    .catch(() => {});

  const loggingrc = ghostRequire('./loggingrc');
  process.stdout.write(
    JSON.stringify({
      builtBeforeBoot,
      adoptedEarly: early === undefined ? null : early === logging,
      legacyIsProvided: ghostRequire('@tryghost/logging') === logging,
      serviceLogged: errors.length === 1 && /webhookSecret is missing/.test(errors[0]),
      logger: {
        env: logging.env,
        domain: logging.domain,
        path: logging.path,
        level: logging.level,
        transports: logging.transports,
        rotation: logging.rotation,
        metadata: logging.metadata,
      },
      metricsMetadata: metrics.metadata,
      loggingrc,
    }),
  );
}

main().catch((error) => {
  process.stderr.write(String(error && error.stack));
  process.exitCode = 1;
});
