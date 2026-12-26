import { isMainThread } from 'node:worker_threads';
// The factory entry point builds no logger and reads no configuration on
// import, unlike `@tryghost/logging` itself.
import loggingFactory from '@tryghost/logging/factory.js';

const { GhostLogger } = loggingFactory;

export type Logger = loggingFactory.GhostLogger;
export type LoggerOptions = loggingFactory.GhostLoggerOptions;

/**
 * Builds a logger from `options`. Each call builds a new one.
 *
 * Off the main thread the logger uses the `parent` transport instead of the
 * configured ones, so it logs through the logger of the thread that started it.
 */
export function createLogger(options: LoggerOptions): Logger {
  return new GhostLogger(isMainThread ? options : { ...options, transports: ['parent'] });
}
