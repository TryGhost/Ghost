import errors from '@tryghost/errors';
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
 * Options passed to `EventBus.emit`.
 */
export interface EmitOptions {
  readonly transacting?: EventBusTransaction | undefined;
}

interface SubscriberEntry {
  handler: (payload: never) => Promise<void> | void;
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
 * Subscribers run once the injected `afterCommit` runs them for the emitter's
 * transaction, or at once when there is none. They are started in registration order without being awaited
 * by the emitter or each other, and handler errors are caught and logged.
 */
export class EventBus {
  readonly #logger: EventBusLogger;
  readonly #afterCommit: AfterCommitFn;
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
   * Registers a subscriber for an event.
   */
  register<E extends EventDefinition>(event: E, handler: EventHandler<E>): void {
    this.#getOrCreateList(event.name).push({ handler });
  }

  /**
   * Removes all registered and subscribed handlers.
   */
  clearSubscribers(): void {
    this.#subscribers.clear();
  }

  /**
   * Validates `payload` against `event.schema` via `safeParse` and delivers the
   * original payload object to subscribers, either synchronously or through
   * `afterCommit` for the supplied transaction.
   */
  emit<E extends EventDefinition>(event: E, payload: EventPayload<E>, options?: EmitOptions): void {
    this.#validatePayload(event, payload);

    if (options?.transacting) {
      this.#scheduleAfterCommit(event.name, payload, options.transacting);
      return;
    }

    this.#deliver(event.name, payload);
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
        // A rollback reaches the emitter as its own transaction's rejection, so dropping the
        // event needs no log line of its own.
        () => settle(),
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
