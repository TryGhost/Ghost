// Composes logging in a fresh process the way boot does, through bootstrap
// after config has loaded, then reports what the legacy import, metrics and
// the export requests service got. Run from ghost/ with
// `--conditions=source --import=tsx`; pass `early` to load @tryghost/logging
// before bootstrap provides the logger, as an early import would.
import { createRequire } from 'node:module';
import path from 'node:path';
import type { GhostLogger } from '@tryghost/logging';

const ghostRoot = path.join(__dirname, '../../..');
// Loads modules as boot does, from Ghost's own root.
const ghostRequire = createRequire(path.join(ghostRoot, 'index.js'));

async function main() {
  const loggingFactory = ghostRequire('@tryghost/logging/factory');
  const early = process.argv.includes('early') ? ghostRequire('@tryghost/logging') : undefined;
  // ghost/index.js imports bootstrap before it boots, so importing it must not
  // load @tryghost/logging either.
  ghostRequire('./bootstrap');
  const builtBeforeBoot = loggingFactory.getInstance() !== undefined;

  // Step 0 of core/boot.js, with the composition bootstrap passes it
  ghostRequire('./core/shared/config');
  const { provideLogger } = ghostRequire('./bootstrap/logging');
  if (early !== undefined) {
    try {
      provideLogger();
    } catch (error) {
      process.stdout.write(
        JSON.stringify({
          builtBeforeBoot,
          rejectedEarly: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
          legacyStillEarly: ghostRequire('@tryghost/logging') === early,
        }),
      );
      return;
    }
  }
  const logging: GhostLogger = provideLogger();
  // The test harness boots Ghost several times in one process.
  const repeated = provideLogger() === logging;
  const metrics = ghostRequire('@tryghost/metrics');

  const config = ghostRequire('./core/shared/config');
  config.set('hostSettings:export:webhookUrl', 'https://export.example/');
  config.set('hostSettings:export:webhookSecret', '');
  const errors: unknown[] = [];
  logging.error = (message: unknown) => {
    errors.push(message);
  };
  const exportRequests = ghostRequire('./core/server/services/export-requests').default;
  // As initCore hands it the logger step 0 provided.
  await exportRequests.init({ logging });
  await exportRequests.service
    .requestExport({ components: { content: true }, requestedByUserId: '1' })
    .catch(() => {});

  const loggingrc = ghostRequire('./loggingrc');
  process.stdout.write(
    JSON.stringify({
      builtBeforeBoot,
      repeated,
      legacyIsProvided: ghostRequire('@tryghost/logging') === logging,
      serviceLogged: errors.length === 1 && /webhookSecret is missing/.test(String(errors[0])),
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

main().catch((error: unknown) => {
  process.stderr.write(String(error instanceof Error ? error.stack : error));
  process.exitCode = 1;
});
