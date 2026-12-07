import errors from '@tryghost/errors';
import type { z } from 'zod';
import type { EventDefinition, EventHandler, EventPayload } from '@tryghost/support/events';

/**
 * Minimal logger interface required by `EventBus`.
 */
export interface EventBusLogger {
  error(...args: unknown[]): void;
  warn(...args: unknown[]): void;
}

/**
 * Minimal transaction shape passed through to `afterCommit`.
 */
export interface EventBusTransaction {
  executionPromise: Promise<unknown>;
  parentTransaction?: EventBusTransaction;
}

/**
 * Transaction commit deferral callback compatible with Ghost's `afterCommit`.
 */
export type AfterCommitFn = <T>(
  transacting: EventBusTransaction | undefined,
  fn: () => T,
  onFailure: (err: unknown) => void,
) => T | undefined;

/**
 * Configuration for constructing an `EventBus`.
 */
export interface EventBusOptions {
  readonly logger: EventBusLogger;
  readonly afterCommit: AfterCommitFn;
  readonly testHelpers?: boolean;
}

/**
 * Test-only controls exposed by `EventBus.forTests()`.
 */
export interface EventBusTestHelpers {
  allSettled(): Promise<void>;
  subscribe<E extends EventDefinition>(event: E, handler: EventHandler<E>): () => void;
  setThrowOnValidationError(enabled: boolean): void;
}

/**
 * Subscriber callback signature for handlers running inside an open transaction.
 */
export type InTransactionEventHandler<
  E extends EventDefinition,
  TTransaction extends EventBusTransaction = EventBusTransaction,
  TContext = unknown,
> = (
  trx: TTransaction,
  context: TContext | undefined,
  payload: EventPayload<E>,
) => Promise<void> | void;

/**
 * Phase-keyed subscribers registered for an event.
 */
export type EventSubscriberPhases<
  E extends EventDefinition,
  TTransaction extends EventBusTransaction = EventBusTransaction,
  TContext = unknown,
> = [E['transactional']] extends [true]
  ? {
      readonly inTransaction?: readonly InTransactionEventHandler<E, TTransaction, TContext>[];
      readonly afterCommit?: readonly EventHandler<E>[];
    }
  : {
      readonly inTransaction?: never;
      readonly afterCommit?: readonly EventHandler<E>[];
    };

/**
 * Options passed to `EventBus.emit`.
 */
export interface EmitOptions {
  readonly transacting?: EventBusTransaction | undefined;
}

/**
 * Options passed to `EventBus.emitInTransaction`.
 */
export interface EmitInTransactionOptions<
  TTransaction extends EventBusTransaction = EventBusTransaction,
  TContext = unknown,
> {
  readonly transacting: TTransaction;
  readonly context?: TContext;
}

interface SubscriberEntry {
  handler: (payload: never) => Promise<void> | void;
}

interface InTransactionSubscriberEntry<TTransaction extends EventBusTransaction, TContext> {
  handler: (
    trx: TTransaction,
    context: TContext | undefined,
    payload: never,
  ) => Promise<void> | void;
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    'then' in value &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/**
 * Typed in-process event bus.
 *
 * `inTransaction` subscribers run sequentially and are awaited inside the
 * emitter's transaction before `afterCommit` is scheduled. `afterCommit`
 * subscribers are started in registration order without being awaited by the
 * emitter or each other, and handler errors are caught and logged.
 */
export class EventBus<
  TTransaction extends EventBusTransaction = EventBusTransaction,
  TContext = unknown,
> {
  readonly #logger: EventBusLogger;
  readonly #afterCommit: AfterCommitFn;
  readonly #inTransactionSubscribers = new Map<
    string,
    InTransactionSubscriberEntry<TTransaction, TContext>[]
  >();
  readonly #subscribers = new Map<string, SubscriberEntry[]>();
  readonly #settleTrackingEnabled: boolean;
  #throwOnValidationError = false;
  #pendingCount = 0;
  #awaitQueue: Array<() => void> = [];
  #testHelpers: EventBusTestHelpers | undefined;

  constructor(options: EventBusOptions) {
    this.#logger = options.logger;
    this.#afterCommit = options.afterCommit;
    this.#settleTrackingEnabled = options.testHelpers ?? false;
  }

  /**
   * Registers phase-keyed subscribers for an event.
   */
  register<E extends EventDefinition>(
    event: E,
    phases: EventSubscriberPhases<E, TTransaction, TContext>,
  ): void {
    const inTransaction = (
      phases as {
        readonly inTransaction?: readonly InTransactionEventHandler<E, TTransaction, TContext>[];
      }
    ).inTransaction;

    if (inTransaction !== undefined) {
      if (!event.transactional) {
        throw new errors.IncorrectUsageError({
          message: `Cannot register inTransaction handlers for non-transactional event "${event.name}"`,
        });
      }

      if (inTransaction.length > 0) {
        const inTxList = this.#getOrCreateInTransactionList(event.name);
        for (const handler of inTransaction) {
          inTxList.push({ handler });
        }
      }
    }

    const handlers = phases.afterCommit;
    if (!handlers || handlers.length === 0) {
      return;
    }

    const list = this.#getOrCreateList(event.name);
    for (const handler of handlers) {
      list.push({ handler });
    }
  }

  /**
   * Removes all registered and subscribed handlers.
   */
  clearSubscribers(): void {
    this.#inTransactionSubscribers.clear();
    this.#subscribers.clear();
  }

  /**
   * Validates `payload` against `event.schema` via `safeParse` and delivers the
   * original payload object to subscribers, either synchronously or after the
   * supplied transaction commits.
   */
  emit<E extends EventDefinition<string, z.ZodType, false>>(
    event: E,
    payload: EventPayload<E>,
    options?: EmitOptions,
  ): void {
    if (event.transactional) {
      throw new errors.IncorrectUsageError({
        message: `Transactional event "${event.name}" must be emitted with emitInTransaction()`,
      });
    }

    this.#validatePayload(event, payload);

    if (options?.transacting) {
      this.#scheduleAfterCommit(event.name, payload, options.transacting);
      return;
    }

    this.#deliver(event.name, payload);
  }

  /**
   * Validates `payload` against `event.schema` via `safeParse`, sequentially
   * awaits `inTransaction` handlers inside `options.transacting`, and then
   * schedules `afterCommit` handlers via `afterCommit(options.transacting, ...)`.
   *
   * Any error thrown or rejected by an `inTransaction` handler propagates to the
   * caller and skips scheduling `afterCommit`. MySQL does not abort an open
   * transaction on a failed statement, so a caller that catches an error from
   * `emitInTransaction` and continues will commit the write with partial
   * `inTransaction` handler writes and no `afterCommit` delivery.
   */
  async emitInTransaction<E extends EventDefinition<string, z.ZodType, true>>(
    event: E,
    payload: EventPayload<E>,
    options: EmitInTransactionOptions<TTransaction, TContext>,
  ): Promise<void> {
    if (!event.transactional) {
      throw new errors.IncorrectUsageError({
        message: `Cannot call emitInTransaction() for non-transactional event "${event.name}"`,
      });
    }

    if (!options?.transacting) {
      throw new errors.IncorrectUsageError({
        message: `emitInTransaction() for event "${event.name}" requires options.transacting`,
      });
    }

    this.#validatePayload(event, payload);

    const tracked = this.#settleTrackingEnabled;
    if (tracked) {
      this.#pendingCount += 1;
    }

    try {
      const inTxList = this.#inTransactionSubscribers.get(event.name);
      if (inTxList && inTxList.length > 0) {
        const entries = [...inTxList];
        for (const entry of entries) {
          await entry.handler(options.transacting, options.context, payload as never);
        }
      }

      this.#scheduleAfterCommit(event.name, payload, options.transacting);
    } finally {
      if (tracked) {
        this.#onSettled();
      }
    }
  }

  /**
   * Returns test-only helpers (`allSettled`, `subscribe`, `setThrowOnValidationError`).
   * Throws `IncorrectUsageError` unless constructed with `{ testHelpers: true }`.
   */
  forTests(): EventBusTestHelpers {
    if (!this.#settleTrackingEnabled) {
      throw new errors.IncorrectUsageError({
        message: 'EventBus test helpers are only available when testHelpers is enabled',
      });
    }

    if (!this.#testHelpers) {
      this.#testHelpers = {
        allSettled: () => this.#allSettled(),
        subscribe: <E extends EventDefinition>(event: E, handler: EventHandler<E>) =>
          this.#subscribe(event, handler),
        setThrowOnValidationError: (enabled: boolean) => {
          this.#throwOnValidationError = enabled;
        },
      };
    }

    return this.#testHelpers;
  }

  #validatePayload<E extends EventDefinition>(event: E, payload: EventPayload<E>): void {
    let validation: { readonly success: boolean; readonly error?: unknown };
    try {
      validation = event.schema.safeParse(payload);
    } catch (err) {
      if (this.#throwOnValidationError) {
        throw err;
      }
      this.#logger.warn(`Failed to validate payload for event "${event.name}"`, err);
      return;
    }

    if (!validation.success) {
      if (this.#throwOnValidationError) {
        throw validation.error;
      }
      this.#logger.warn(`Invalid payload for event "${event.name}"`, validation.error);
    }
  }

  #subscribe<E extends EventDefinition>(event: E, handler: EventHandler<E>): () => void {
    const list = this.#getOrCreateList(event.name);
    const entry: SubscriberEntry = { handler };
    list.push(entry);

    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;

      const currentList = this.#subscribers.get(event.name);
      if (!currentList) {
        return;
      }

      const index = currentList.indexOf(entry);
      if (index !== -1) {
        currentList.splice(index, 1);
      }
      if (currentList.length === 0) {
        this.#subscribers.delete(event.name);
      }
    };
  }

  #allSettled(): Promise<void> {
    if (this.#pendingCount === 0) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      this.#awaitQueue.push(resolve);
    });
  }

  #getOrCreateInTransactionList(
    eventName: string,
  ): InTransactionSubscriberEntry<TTransaction, TContext>[] {
    let list = this.#inTransactionSubscribers.get(eventName);
    if (!list) {
      list = [];
      this.#inTransactionSubscribers.set(eventName, list);
    }
    return list;
  }

  #getOrCreateList(eventName: string): SubscriberEntry[] {
    let list = this.#subscribers.get(eventName);
    if (!list) {
      list = [];
      this.#subscribers.set(eventName, list);
    }
    return list;
  }

  #scheduleAfterCommit(
    eventName: string,
    payload: unknown,
    transacting: EventBusTransaction,
  ): void {
    const list = this.#subscribers.get(eventName);
    if (!list || list.length === 0) {
      return;
    }

    const tracked = this.#settleTrackingEnabled;
    let settled = !tracked;
    const settle = () => {
      if (!settled) {
        settled = true;
        this.#onSettled();
      }
    };
    if (tracked) {
      this.#pendingCount += 1;
    }

    try {
      this.#afterCommit(
        transacting,
        () => {
          try {
            this.#deliver(eventName, payload);
          } finally {
            settle();
          }
        },
        (err: unknown) => {
          this.#logger.error(`Skipped event "${eventName}" after transaction failure`, err);
          settle();
        },
      );
    } catch (err) {
      // `afterCommit` threw while scheduling, so neither callback will run.
      settle();
      throw err;
    }
  }

  #deliver(eventName: string, payload: unknown): void {
    const list = this.#subscribers.get(eventName);
    if (!list || list.length === 0) {
      return;
    }

    const entries = [...list];
    const tracked = this.#settleTrackingEnabled;
    if (tracked) {
      this.#pendingCount += entries.length;
    }

    for (const entry of entries) {
      try {
        const result = entry.handler(payload as never);
        if (isThenable(result)) {
          result.then(
            () => {
              if (tracked) {
                this.#onSettled();
              }
            },
            (err: unknown) => {
              this.#logger.error(`Unhandled error in event handler for event "${eventName}"`, err);
              if (tracked) {
                this.#onSettled();
              }
            },
          );
        } else if (tracked) {
          this.#onSettled();
        }
      } catch (err) {
        this.#logger.error(`Unhandled error in event handler for event "${eventName}"`, err);
        if (tracked) {
          this.#onSettled();
        }
      }
    }
  }

  #onSettled(): void {
    this.#pendingCount -= 1;

    if (this.#pendingCount === 0 && this.#awaitQueue.length > 0) {
      const waiters = this.#awaitQueue;
      this.#awaitQueue = [];
      for (const resolve of waiters) {
        resolve();
      }
    }
  }
}
