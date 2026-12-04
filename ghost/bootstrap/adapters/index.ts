import type { AdapterManager } from '#foundation/adapter-manager';
import type { ConfigInstance } from '../../core/shared/config/loader';
import type * as BaseClassesModule from './base-classes';
import { buildAdapterPaths } from './adapter-paths';
import { normalizeAdapterConfig } from './config';

type GhostAdapterManager = AdapterManager<typeof BaseClassesModule.baseClasses>;

let adapterManager: GhostAdapterManager | undefined;

/**
 * Returns Ghost's configured adapter manager: Foundation's generic loading,
 * validation and instance management, composed with Ghost's adapter registry,
 * search paths, module loader and configuration. Built the first time it is
 * called and the same manager, with its cached adapters, on every later call.
 *
 * `getAdapter` resolves the active adapter and its options from config on each
 * call, so runtime config changes are always reflected. Boot validates the
 * configured adapters with `init()`.
 */
export function provideAdapterManager(): GhostAdapterManager {
  if (!adapterManager) {
    // Required on call, so importing bootstrap loads no config and no adapter
    // base packages, some of which load @tryghost/logging on import.
    const {
      AdapterManager: Manager,
    }: { AdapterManager: typeof AdapterManager } = require('#foundation/adapter-manager');
    const { baseClasses }: typeof BaseClassesModule = require('./base-classes');
    const config: ConfigInstance = require('../../core/shared/config');
    adapterManager = new Manager({
      // Adapters are required from here, inside the ghost package, so a bare
      // name resolves through Ghost's own node_modules.
      loadAdapterFromPath: require,
      getConfig: () => normalizeAdapterConfig(config),
      pathsToAdapters: buildAdapterPaths(config),
      baseClasses,
    });
  }
  return adapterManager;
}
