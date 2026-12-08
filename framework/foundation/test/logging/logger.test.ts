import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import loggingFactory from '@tryghost/logging/factory.js';
import { describe, expect, it, vi } from 'vitest';
import { createLogger } from '../../src/logging/index.ts';
import type { LoggerOptions } from '../../src/logging/index.ts';

// Evaluated after the imports above have run.
const builtOnImport = loggingFactory.getInstance();

describe('logging', function () {
  it('builds no logger on import', function () {
    expect(builtOnImport).toBeUndefined();
  });

  it('builds the logger from the options it is given', async function () {
    const logPath = await mkdtemp(path.join(tmpdir(), 'foundation-logging-'));
    try {
      const rotation = { enabled: true, period: '1d', count: 3 };
      const logger = createLogger({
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

  it('builds a new logger on each call and registers none', function () {
    const first = createLogger({ name: 'First', transports: ['stdout'], level: 'fatal' });
    const second = createLogger({ name: 'Second', transports: ['stdout'], level: 'fatal' });

    expect(second).not.toBe(first);
    expect(second.name).toBe('Second');
    // Registering a logger for direct `@tryghost/logging` imports is the
    // application's choice, not Foundation's.
    expect(loggingFactory.getInstance()).toBeUndefined();
  });

  it('uses the parent transport off the main thread, without changing the options', async function () {
    vi.resetModules();
    vi.doMock('node:worker_threads', () => ({ isMainThread: false }));
    try {
      const { createLogger: createWorkerLogger } = await import('../../src/logging/index.ts');
      const options: LoggerOptions = { name: 'Worker', transports: ['file', 'stdout'] };

      const logger = createWorkerLogger(options);

      expect(logger.name).toBe('Worker');
      expect(logger.transports).toEqual(['parent']);
      expect(options.transports).toEqual(['file', 'stdout']);
    } finally {
      vi.doUnmock('node:worker_threads');
    }
  });
});
