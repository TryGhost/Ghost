import { isMainThread } from 'node:worker_threads';
import errors from '@tryghost/errors';
// The factory entry point builds no logger and reads no configuration on
// import, unlike `@tryghost/logging` itself.
import loggingFactory from '@tryghost/logging/factory.js';

const { GhostLogger, getInstance, setInstance } = loggingFactory;

export type Logger = loggingFactory.GhostLogger;
export type LoggerOptions = loggingFactory.GhostLoggerOptions;

/**
 * Provides this thread's logger, building it from `options` if it does not
 * exist yet.
 *
 * The logger is registered as the one `require('@tryghost/logging')` returns,
 * so code that still loads the logger directly shares it. Call this before
 * anything loads `@tryghost/logging`. If something already did, that load
 * built the thread's logger, which is adopted and returned unchanged, and
 * `options` are not used: a second logger would open a second writer on the
 * same log files.
 *
 * Each thread has its own logger. Off the main thread it logs through the
 * `parent` transport, to the logger of the thread that started it.
 */
export function provideLogger(options: LoggerOptions): Logger {
  const existing = getInstance();
  if (existing) {
    return existing;
  }

  return setInstance(
    new GhostLogger(isMainThread ? options : { ...options, transports: ['parent'] }),
  );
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
