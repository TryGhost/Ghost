import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import loggingFactory from '@tryghost/logging/factory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { getLogger, provideLogger } from '../../src/logging/index.ts';
import type { LoggerOptions } from '../../src/logging/index.ts';

// Evaluated after the imports above have run.
const builtOnImport = loggingFactory.getInstance();

// The legacy entry point builds the thread's logger the first time it loads,
// as Ghost's early imports and worker threads still do. Each test starts as a
// fresh thread would, so it drops the module from the require cache first.
const require = createRequire(import.meta.url);
function loadLegacyLogging() {
  const entry = require.resolve('@tryghost/logging');
  for (const file of [entry, path.join(path.dirname(entry), 'lib', 'logging.js')]) {
    delete require.cache[file];
  }
  return require('@tryghost/logging');
}

function runInWorker(options: LoggerOptions) {
  const worker = new Worker(new URL('./fixtures/thread.ts', import.meta.url), {
    workerData: options,
  });
  return once(worker, 'message').then(([message]) => message);
}

describe('logging', function () {
  afterEach(function () {
    // The documented way to clear the thread's logger between tests.
    require('@tryghost/logging').resetForTesting();
  });

  it('builds no logger on import', function () {
    expect(builtOnImport).toBeUndefined();
    expect(() => getLogger()).toThrow('No logger has been provided for this thread');
  });

  it('builds the logger from the options it is given and shares it with legacy imports', async function () {
    const logPath = await mkdtemp(path.join(tmpdir(), 'foundation-logging-'));
    try {
      const rotation = { enabled: true, period: '1d', count: 3 };
      const logger = provideLogger({
        name: 'TestLog',
        env: 'testing',
        domain: 'example.com',
        level: 'warn',
        transports: ['file'],
        path: logPath,
        rotation,
        metadata: { version: '1.2.3' },
      });

      expect(logger.name).toBe('TestLog');
      expect(logger.level).toBe('warn');
      expect(logger.rotation).toEqual(rotation);
      expect(getLogger()).toBe(logger);
      expect(loadLegacyLogging()).toBe(logger);
      expect(provideLogger({ name: 'Second' })).toBe(logger);

      logger.warn('first line');
      await logger.flush();
      const [line] = (await readFile(path.join(logPath, 'example_com_testing.log'), 'utf8'))
        .trim()
        .split('\n')
        .map((entry) => JSON.parse(entry));
      expect(line).toMatchObject({ name: 'TestLog', msg: 'first line', version: '1.2.3' });
    } finally {
      await rm(logPath, { recursive: true, force: true });
    }
  });

  it('returns the logger it built on a repeat call, ignoring the new options', function () {
    const first = provideLogger({ name: 'First', transports: ['stdout'], level: 'fatal' });

    const second = provideLogger({ name: 'Second', transports: ['file'], level: 'info' });

    expect(second).toBe(first);
    expect(second.name).toBe('First');
    expect(second.transports).toEqual(['stdout']);
    expect(getLogger()).toBe(first);
  });

  it('throws when a logger it did not build already exists, and leaves that logger in place', function () {
    // A logger provided earlier in this thread must not make a foreign one acceptable.
    provideLogger({ name: 'Earlier', transports: ['stdout'], level: 'fatal' });
    require('@tryghost/logging').resetForTesting();
    const legacy = loadLegacyLogging();

    expect(() => provideLogger({ name: 'Unused', transports: ['stdout'] })).toThrow(
      'Something loaded @tryghost/logging before boot provided the logger',
    );
    expect(getLogger()).toBe(legacy);
  });

  it('gives each thread its own logger, using the parent transport off the main thread', async function () {
    const main = provideLogger({ name: 'Main', transports: ['stdout'], level: 'fatal' });

    const worker = await runInWorker({ name: 'Worker', transports: ['file', 'stdout'] });

    expect(worker).toEqual({
      builtOnImport: false,
      name: 'Worker',
      transports: ['parent'],
      legacyIsProvided: true,
    });
    expect(getLogger()).toBe(main);
    expect(main.transports).toEqual(['stdout']);
  });
});
