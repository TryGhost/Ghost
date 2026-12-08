/**
 * The bridge for Core code that cannot take arguments yet, such as models, API
 * validators and middleware. Boot registers each instance bootstrap built
 * here, at the phase where it becomes valid; that code reads it through the
 * instance's accessor file beside this one.
 *
 * Only these import this module: `core/boot.js`, the accessor files, the test
 * setup in `ghost/test/utils/`, and `ghost/MigratorConfig.mts` and
 * `tools/gx/repl.ts`, which load models without booting Ghost and so register
 * the instances those models use. Boot registers every instance, Better Auth's
 * only under `auth:engine: better-auth`. The test setup registers the adapter
 * manager, the limit service and the mail policy, `gx repl` the adapter
 * manager and the limit service, and `MigratorConfig.mts` only the adapter
 * manager.
 * Code that can take arguments receives the instance from boot instead, and
 * the list of files that import an accessor should only shrink: a new one
 * fails `composition-accessors` in `.dependency-cruiser.cjs` unless a
 * reviewed entry is added to the known-violations file.
 *
 * The bridge builds and starts nothing, and has no reset: a test that needs a
 * thread with nothing registered runs in its own process or worker.
 */
import errors from '@tryghost/errors';
import type { GhostAuth } from '../server/auth/better-auth';
import type { GhostAdapterManager, SiteDependencies } from '../site-dependencies';

/** The instances the bridge holds, by name. Each has one register function and one accessor file. */
interface Registered {
  adapterManager: GhostAdapterManager;
  limits: SiteDependencies['limits'];
  mail: SiteDependencies['mail'];
  betterAuth: GhostAuth;
}

// The registered instances live on globalThis, which each worker thread has
// its own of, under a Symbol.for key, so that a source and a compiled copy of
// this module in one thread share them.
const registeredKey = Symbol.for('ghost/core/composition:registered');
const registered: Partial<Registered> = ((globalThis as { [registeredKey]?: Partial<Registered> })[
  registeredKey
] ??= {});

function register<Name extends keyof Registered>(name: Name, instance: Registered[Name]): void {
  const existing = registered[name];
  // Ghost boots more than once in one test process, with the same instances.
  if (existing === instance) {
    return;
  }
  if (existing !== undefined) {
    throw new errors.IncorrectUsageError({
      message: `A different ${name} is already registered in this thread. Register each instance once, from boot.`,
    });
  }
  registered[name] = instance;
}

/** Returns a registered instance, and throws until boot has registered it. For the accessor files only. */
export function read<Name extends keyof Registered>(name: Name): Registered[Name] {
  const instance = registered[name];
  if (instance === undefined) {
    const where =
      name === 'betterAuth'
        ? 'Only boot registers it, and only under auth:engine: better-auth; the test setup and gx repl do not.'
        : 'Start Ghost through boot() in ghost/bootstrap; unit tests register it in ghost/test/utils/vitest-setup.ts.';
    throw new errors.IncorrectUsageError({
      message: `${name} used before boot registered it. ${where}`,
    });
  }
  return instance;
}

/** Registers Ghost's adapter manager. Boot calls it right after the logger, before anything loads code that captures adapters. */
export function registerAdapterManager(adapterManager: GhostAdapterManager): void {
  register('adapterManager', adapterManager);
}

/**
 * Registers Ghost's limit service. Boot calls it in the shared phase, before
 * settings; `gx repl` calls it too, because the models it loads check limits.
 * `MigratorConfig.mts` does not, because nothing knex-migrator runs checks one.
 */
export function registerLimits(limits: SiteDependencies['limits']): void {
  register('limits', limits);
}

/**
 * Registers Ghost's mail policy. Boot calls it in the shared phase, before
 * settings; the policy reads settings only when an email is sent or a sender
 * address is validated.
 */
export function registerMail(mail: SiteDependencies['mail']): void {
  register('mail', mail);
}

/** Registers Better Auth's instance. Boot calls it in initCore, after settings, only under `auth:engine: better-auth`. */
export function registerBetterAuth(betterAuth: GhostAuth): void {
  register('betterAuth', betterAuth);
}
