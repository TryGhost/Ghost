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
  readonly start?: (api: Api, dependencies: Dependencies) => unknown;
  /**
   * Releases what `start` acquired. Also runs when `start` fails, so it must be
   * safe after a partial start.
   */
  readonly stop?: (api: Api) => unknown;
}

/** What {@link defineModule} returns. It has no getter: whoever calls start() passes the API on. */
export interface Module<Dependencies, Api> {
  /** Starts the module once and resolves with its public interface. */
  readonly start: (dependencies: Dependencies) => Promise<Api>;
  /** Stops a started module. Does nothing if it is not started. */
  readonly stop: () => Promise<void>;
}

// Rejects an asynchronous `create` at compile time: a create that returns a
// promise makes `create` itself the wrong type.
type SynchronousCreate<Api> =
  Api extends PromiseLike<unknown>
    ? { readonly create: 'create must be synchronous; await in start instead' }
    : unknown;

/**
 * Defines a shared module: a synchronous `create`, plus optional `start` and
 * `stop` hooks.
 *
 * `create` runs once, on the first start(). Overlapping and repeated start()
 * calls share one result until stop(), and their dependencies after the first
 * are ignored. A failed start keeps no result, so the next start() tries
 * again: it reruns `create` if `create` failed, and otherwise `start` on the
 * same instance. start() after stop() runs `start` again on the same instance.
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
  let starting: Promise<Api> | undefined;

  async function startModule(dependencies: Dependencies): Promise<Api> {
    created ??= { api: build(dependencies) };
    const { api } = created;
    try {
      await lifecycle.start?.(api, dependencies);
    } catch (error) {
      await lifecycle.stop?.(api);
      throw error;
    }
    started = true;
    return api;
  }

  function build(dependencies: Dependencies): Api {
    const api = lifecycle.create(dependencies);
    // JavaScript callers bypass the type that rejects an asynchronous create.
    if (api instanceof Promise) {
      // Nothing can await it any more, so do not let it reject unhandled.
      api.catch(() => {});
      throw new errors.IncorrectUsageError({
        message: `${name} create() returned a promise. create must be synchronous; await in start instead.`,
      });
    }
    return api;
  }

  return {
    start(dependencies: Dependencies): Promise<Api> {
      starting ??= startModule(dependencies).catch((error: unknown) => {
        starting = undefined;
        throw error;
      });
      return starting;
    },
    async stop(): Promise<void> {
      // A stop() during a start stops the module once it has started.
      await starting?.catch(() => {});
      if (!started || created === undefined) {
        return;
      }
      started = false;
      starting = undefined;
      await lifecycle.stop?.(created.api);
    },
  };
}
