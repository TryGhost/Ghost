import type { SharedDependencies } from '../core/site-dependencies';
import { limits } from '../shared/limits';
import { provideLogger } from './logging';

// The shared modules this thread starts. They live on globalThis, which each
// worker thread has its own of, under a Symbol.for key: a source and a compiled
// copy of this file each import their own copy of every module, and only the
// copies the first one recorded are started, so the thread has one instance.
const modulesKey = Symbol.for('ghost/bootstrap/shared:modules');
type ModulesSlot = { [modulesKey]?: { readonly limits: typeof limits } };

/**
 * The shared phase. Starts Ghost's shared modules with their dependencies and
 * returns their public interfaces, which boot adds to the site dependencies.
 * `core/boot.js` calls it in `initCore`, before settings.
 *
 * Each call starts the modules again, so they read config again, as each boot
 * did before: Ghost boots more than once in one test process, and a test that
 * changes host config calls this to reload it. Every call returns the same
 * instances.
 */
export async function startShared(): Promise<SharedDependencies> {
  const modules = ((globalThis as ModulesSlot)[modulesKey] ??= { limits });

  await modules.limits.stop();
  const limitService = await modules.limits.start({
    config: require('../core/shared/config'),
    db: require('../core/server/data/db'),
    logging: provideLogger(),
  });

  return { limits: limitService };
}
