import errors from '@tryghost/errors';
import type { Knex } from 'knex';
import { EventBus, type AfterCommitFn, type EventBusLogger } from '#support/events';
import type { RequestContext } from './request-context';

export type GhostEventBus = EventBus<Knex.Transaction, RequestContext>;

export interface EventBusInitOptions {
  readonly logger: EventBusLogger;
  readonly afterCommit: AfterCommitFn;
}

let instance: GhostEventBus | undefined;

/**
 * Initializes the process-wide typed event bus.
 *
 * A second call (in-process reboot in test harnesses) clears registered
 * subscribers and returns the existing instance, ignoring the `logger` and
 * `afterCommit` arguments passed to it.
 */
export function init({ logger, afterCommit }: EventBusInitOptions): GhostEventBus {
  if (instance) {
    instance.clearSubscribers();
    return instance;
  }

  instance = new EventBus<Knex.Transaction, RequestContext>({
    logger,
    afterCommit,
    testHelpers: process.env.NODE_ENV?.startsWith('test') ?? false,
  });

  return instance;
}

/**
 * Reports whether `init()` has initialized the event bus in this process.
 */
export function isInitialized(): boolean {
  return instance !== undefined;
}

/**
 * Returns the initialized typed event bus instance.
 *
 * Throws `IncorrectUsageError` if called before `init()`.
 */
export function getInstance(): GhostEventBus {
  if (!instance) {
    throw new errors.IncorrectUsageError({
      message: 'Event bus used before init(). Call init() from boot first.',
    });
  }
  return instance;
}
