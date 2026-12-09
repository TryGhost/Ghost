// A default import: @tryghost/errors is CommonJS, so Node's ESM loader cannot
// see its named exports.
import errors from '@tryghost/errors';

/**
 * Builds a service's instance, synchronously. It takes no argument, or one: the
 * dependencies boot hands the root. Support cannot know the application's type
 * for them, so a root names it on its parameter and `init()` takes the same type.
 */
type CreateService<Service, Dependencies> = (dependencies: Dependencies) => Service;

// Rejects an asynchronous `create` at compile time, as defineModule does: a
// create that can return a promise makes the definition itself the wrong type.
// The tuples stop the check distributing over a union such as
// `Service | Promise<Service>`. Unlike defineModule, a create that returns
// `any` passes: roots that build from untyped CommonJS return it.
type SynchronousCreate<Service> = 0 extends 1 & Service
  ? unknown
  : [Extract<Service, PromiseLike<unknown>>] extends [never]
    ? unknown
    : { readonly create: 'create must be synchronous; await in start instead' };

/** `init()` takes the argument `create` declares, or none when `create` takes none. */
type InitArguments<Dependencies> = unknown extends Dependencies ? [] : [dependencies: Dependencies];

/** Separates what a service builds once from what it acquires on each boot. */
export interface ServiceLifecycle<Service, Dependencies = unknown> {
  /** Builds the instance once per process, synchronously, optionally from the dependencies boot passes init(). The instance is retained across stop(). */
  readonly create: CreateService<Service, Dependencies>;
  /** Does the awaited startup work and acquires listeners, timers and the like. Runs after `create`, and on each init() after a stop(). It may be asynchronous. */
  readonly start?: (service: Service) => unknown;
  /** Releases what `start` acquired. Also cleans up a failed `start`, so it must be safe after a partial one. */
  readonly stop?: (service: Service) => unknown;
}

interface ServiceRoot<Service, Dependencies> {
  /** Takes the dependencies `create` declares, which boot passes; a root whose `create` takes none is initialized without. */
  readonly init: (...dependencies: InitArguments<Dependencies>) => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly service: Service;
}

/**
 * Provides init(), stop() and a .service getter for one application-owned instance.
 *
 * @param name - Service name used when reporting access before initialization.
 * @param definition - A `create` callback that synchronously returns a ready
 * instance, or a {@link ServiceLifecycle} whose `create` builds the instance and
 * whose `start` and `stop` hooks do the awaited startup work and release it.
 * `create` must not return a promise; the types reject one, and init() rejects
 * one at runtime with an IncorrectUsageError. `create` may take one
 * typed argument, which init() then requires and passes on. If `create` fails
 * after acquiring resources it must release them before throwing; defineService
 * can only clean up a failed `start`.
 * An optional extras object groups transitional helpers without invoking them.
 * Transitional: exists until callers stop using signing-keys and link-redirection extras.
 * Delete when neither root needs to expose these helpers.
 * @see [Service](../../README.md#service)
 */
export function defineService<Service, Dependencies = unknown>(
  name: string,
  definition: (CreateService<Service, Dependencies> | ServiceLifecycle<Service, Dependencies>) &
    SynchronousCreate<Service>,
): ServiceRoot<Service, Dependencies>;
// eslint-disable-next-line no-redeclare -- TypeScript overload for a root with extras.
export function defineService<Service, Extras extends object, Dependencies = unknown>(
  name: string,
  definition: (CreateService<Service, Dependencies> | ServiceLifecycle<Service, Dependencies>) &
    SynchronousCreate<Service>,
  extras: Extras,
): ServiceRoot<Service, Dependencies> & { readonly extras: Extras };
// eslint-disable-next-line no-redeclare -- Implementation shared by both TypeScript overloads.
export function defineService<Service, Extras extends object, Dependencies = unknown>(
  name: string,
  definition: CreateService<Service, Dependencies> | ServiceLifecycle<Service, Dependencies>,
  extras?: Extras,
) {
  const lifecycle: ServiceLifecycle<Service, Dependencies> =
    typeof definition === 'function' ? { create: definition } : definition;

  let created: { readonly service: Service } | undefined;
  // Set by the first successful start; stop() does not clear it.
  let ready = false;
  let started = false;
  let initialization: Promise<void> | undefined;

  async function startService(dependencies: Dependencies): Promise<void> {
    const { service } = (created ??= { service: build(dependencies) });
    try {
      await lifecycle.start?.(service);
    } catch (error) {
      await lifecycle.stop?.(service);
      throw error;
    }
    ready = true;
    started = true;
  }

  function build(dependencies: Dependencies): Service {
    const service: unknown = lifecycle.create(dependencies);
    // The types cannot see a promise behind `any`, which CommonJS roots return,
    // so check at runtime as defineModule does. Reading `then` does not call it.
    if (
      (typeof service === 'object' || typeof service === 'function') &&
      service !== null &&
      typeof (service as { then?: unknown }).then === 'function'
    ) {
      if (service instanceof Promise) {
        // Nothing can await it any more, so do not let it reject unhandled.
        service.catch(() => {});
      }
      // Like a create that throws, this publishes nothing: the next init() calls create again.
      throw new errors.IncorrectUsageError({
        message: `${name} create() returned a promise. create must be synchronous; await in start instead.`,
      });
    }
    return service as Service;
  }

  const root = {
    init(...[dependencies]: InitArguments<Dependencies>): Promise<void> {
      // A root whose `create` takes nothing is initialized with nothing.
      initialization ??= startService(dependencies as Dependencies).catch((error) => {
        initialization = undefined;
        throw error;
      });
      return initialization;
    },
    async stop(): Promise<void> {
      if (!started || created === undefined) {
        return;
      }
      started = false;
      initialization = undefined;
      await lifecycle.stop?.(created.service);
    },
    get service(): Service {
      if (!ready || created === undefined) {
        throw new errors.IncorrectUsageError({
          message: `${name} used before init(). Call init() from boot first.`,
        });
      }
      return created.service;
    },
  };

  return extras === undefined ? root : Object.assign(root, { extras });
}
