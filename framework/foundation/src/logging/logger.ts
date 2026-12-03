import { isMainThread } from 'node:worker_threads';
import errors from '@tryghost/errors';
// The factory entry point builds no logger and reads no configuration on
// import, unlike `@tryghost/logging` itself.
import loggingFactory from '@tryghost/logging/factory.js';

const { GhostLogger, getInstance, setInstance } = loggingFactory;

export type Logger = loggingFactory.GhostLogger;
export type LoggerOptions = loggingFactory.GhostLoggerOptions;

// The logger provideLogger() built for this thread. It lives on globalThis,
// which each worker thread has its own of, under a Symbol.for key so that a
// source and a compiled copy of this module in one thread agree on it.
const providedKey = Symbol.for('@tryghost/foundation/logging:provided');
type ProvidedSlot = { [providedKey]?: Logger };

/**
 * Provides this thread's logger, building it from `options` the first time.
 *
 * The logger is registered as the one `require('@tryghost/logging')` returns,
 * so code that still loads the logger directly shares it. A later call returns
 * the same logger and does not use its `options`.
 *
 * Throws if this thread already has a logger that provideLogger() did not
 * build: something loaded `@tryghost/logging` first, and that logger was not
 * configured from these options. Call this before anything loads it.
 *
 * Each thread has its own logger. Off the main thread it logs through the
 * `parent` transport, to the logger of the thread that started it.
 */
export function provideLogger(options: LoggerOptions): Logger {
  const slot = globalThis as ProvidedSlot;
  const existing = getInstance();
  if (existing) {
    if (existing === slot[providedKey]) {
      return existing;
    }
    throw new errors.IncorrectUsageError({
      message:
        'Something loaded @tryghost/logging before boot provided the logger, so this thread already has a logger that was not built from the logging configuration. Provide the logger before anything loads @tryghost/logging.',
    });
  }

  const logger = setInstance(
    new GhostLogger(isMainThread ? options : { ...options, transports: ['parent'] }),
  );
  slot[providedKey] = logger;
  return logger;
}

/**
 * Returns this thread's logger, for the application composition to inject.
 * It builds nothing; it throws if no logger has been provided yet.
 */
export function getLogger(): Logger {
  const logger = getInstance();
  if (!logger) {
    throw new errors.IncorrectUsageError({
      message: 'No logger has been provided for this thread. Call provideLogger() first.',
    });
  }
  return logger;
}
