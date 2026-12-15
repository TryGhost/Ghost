import errors from '@tryghost/errors';

/** The lifecycle of one shared module, as passed to {@link defineModule}. */
export interface ModuleLifecycle<Dependencies, Api> {
  /**
   * Builds the module's public interface from its explicit dependencies. Runs
   * once, synchronously; asynchronous startup work belongs in `start`.
   */
  readonly create: (dependencies: Dependencies) => Api;
  /**
   * Does the startup work: loads state, subscribes, schedules. Runs on the
   * first start() and on each start() after a stop(), with that call's
   * dependencies. It may be asynchronous.
   */
  readonly start?: (api: NoInfer<Api>, dependencies: NoInfer<Dependencies>) => unknown;
  /**
   * Releases what `start` acquired. Also runs when `start` fails, so it must be
   * safe after a partial start.
   */
  readonly stop?: (api: NoInfer<Api>) => unknown;
}

// start() takes no argument when `create` declares none.
type StartArguments<Dependencies> = unknown extends Dependencies
  ? [dependencies?: Dependencies]
  : [dependencies: Dependencies];

/** What {@link defineModule} returns. It has no getter: whoever calls start() passes the API on. */
export interface Module<Dependencies, Api> {
  /** Starts the module once and resolves with its public interface. */
  readonly start: (...dependencies: StartArguments<Dependencies>) => Promise<Api>;
  /**
   * Stops a started module, after any start or stop in progress. Does nothing
   * if it is not started.
   */
  readonly stop: () => Promise<void>;
}

// Rejects an asynchronous `create` at compile time: a create that can return
// a promise makes `create` itself the wrong type. The tuples stop the check
// distributing over a union such as `Api | Promise<Api>`, and `Api` is
// inferred from `create` alone, so a wide hook parameter cannot hide a
// promise. A create that returns `any` is rejected too: `any` may be a promise.
type SynchronousCreate<Api> = [Extract<Api, PromiseLike<unknown>>] extends [never]
  ? unknown
  : { readonly create: 'create must be synchronous; await in start instead' };

/**
 * Defines a shared module: a synchronous `create`, plus optional `start` and
 * `stop` hooks.
 *
 * `create` runs once, on the first start(). Overlapping and repeated start()
 * calls share one result until stop(), and their dependencies after the first
 * are ignored. A failed start keeps no result, so the next start() tries
 * again: it reruns `create` if `create` failed, and otherwise `start` on the
 * same instance. start() after stop() runs `start` again on the same instance,
 * once that stop has finished. A stop() waits for the starts and stops called
 * before it, so overlapping stop() calls all wait for the `stop` hook.
 *
 * Each call keeps its own state. When a source and a compiled copy of a module
 * load in one thread, they are two modules, so the caller must start only one.
 *
 * @param name - Module name, used in errors.
 * @see [defineModule](../../README.md#module)
 */
export function defineModule<Dependencies, Api>(
  name: string,
  lifecycle: ModuleLifecycle<Dependencies, Api> & SynchronousCreate<Api>,
): Module<Dependencies, Api> {
  let created: { readonly api: Api } | undefined;
  let started = false;
  // The current start, shared until stop(). A stop() clears it at once, so a
  // later start() begins a new one, which waits for that stop to finish.
  let starting: Promise<Api> | undefined;
  // The latest stop. Each stop() waits for the stops and the start before it.
  let stopping: Promise<void> | undefined;

  async function startModule(dependencies: Dependencies): Promise<Api> {
    await stopping?.catch(() => {});
    created ??= { api: build(dependencies) };
    const { api } = created;
    try {
      await lifecycle.start?.(api, dependencies);
    } catch (error) {
      try {
        await lifecycle.stop?.(api);
      } catch (cleanupError) {
        // The start failure stays the cause; keep the cleanup failure with it,
        // as SuppressedError does. Best effort: Reflect.defineProperty returns
        // false on a frozen or non-extensible error, and throws on a primitive
        // or from a proxy's trap.
        try {
          Reflect.defineProperty(error as object, 'suppressed', {
            value: cleanupError,
            configurable: true,
            writable: true,
          });
        } catch {
          // Rethrow the start failure without it.
        }
      }
      throw error;
    }
    started = true;
    return api;
  }

  async function stopModule(
    previous: Promise<void> | undefined,
    pending: Promise<Api> | undefined,
  ): Promise<void> {
    await previous?.catch(() => {});
    // A stop() during a start stops the module once it has started.
    await pending?.catch(() => {});
    if (!started || created === undefined) {
      return;
    }
    started = false;
    await lifecycle.stop?.(created.api);
  }

  function build(dependencies: Dependencies): Api {
    const api: unknown = lifecycle.create(dependencies);
    // JavaScript callers bypass the type that rejects an asynchronous create.
    // Reading `then` does not call it.
    if (
      (typeof api === 'object' || typeof api === 'function') &&
      api !== null &&
      typeof (api as { then?: unknown }).then === 'function'
    ) {
      if (api instanceof Promise) {
        // Nothing can await it any more, so do not let it reject unhandled.
        api.catch(() => {});
      }
      throw new errors.IncorrectUsageError({
        message: `${name} create() returned a promise. create must be synchronous; await in start instead.`,
      });
    }
    return api as Api;
  }

  return {
    start(...[dependencies]: StartArguments<Dependencies>): Promise<Api> {
      if (!starting) {
        const attempt: Promise<Api> = startModule(dependencies as Dependencies).catch(
          (error: unknown) => {
            if (starting === attempt) {
              starting = undefined;
            }
            throw error;
          },
        );
        starting = attempt;
      }
      return starting;
    },
    stop(): Promise<void> {
      const current: Promise<void> = stopModule(stopping, starting).finally(() => {
        if (stopping === current) {
          stopping = undefined;
        }
      });
      starting = undefined;
      stopping = current;
      return current;
    },
  };
}
