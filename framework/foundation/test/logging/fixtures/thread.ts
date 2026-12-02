// Runs in a worker thread, which has its own logger registry. Node strips the
// types, so this loads Foundation's source as Ghost's development boot does.
import { createRequire } from 'node:module';
import { parentPort, workerData } from 'node:worker_threads';
import loggingFactory from '@tryghost/logging/factory.js';
import { provideLogger } from '../../../src/logging/index.ts';

const builtOnImport = loggingFactory.getInstance() !== undefined;
const logger = provideLogger(workerData);
const legacy = createRequire(import.meta.url)('@tryghost/logging');

parentPort?.postMessage({
  builtOnImport,
  name: logger.name,
  transports: logger.transports,
  legacyIsProvided: legacy === logger,
});
