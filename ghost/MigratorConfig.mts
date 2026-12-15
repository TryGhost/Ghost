/**
 * knex-migrator requires this exact filename in the project root, therefore, linter naming rules are disabled here.
 * @see https://github.com/TryGhost/knex-migrator
 *
 * Unbuilt, this needs tsx preloaded (the root knex-migrator scripts set
 * NODE_OPTIONS), which maps the `.js` imports to their `.ts` sources. Built
 * trees load tsc's ESM MigratorConfig.mjs.
 */
import { defineConfig } from 'knex-migrator';
import semver from 'semver';
import ghostVersion from '@tryghost/version';
import config from './core/shared/config/index.js';
import { configure } from './core/server/data/db/configure-knex.js';

/**
 * knex-migrator can be used via CLI or within the application
 * when using the CLI, we need to ensure that our global overrides are triggered
 */
import './core/server/overrides.js';

// knex-migrator loads this file without booting Ghost, and its init fixtures load
// the models, some of which capture adapters when they load. Register the adapter
// manager in the legacy registry as boot does. Inside a boot this registers the manager
// boot already registered, which the registry allows.
import { composition } from './bootstrap/index.js';
import { registerAdapterManager } from './core/legacy-registry/index.js';

// Transitional: exists until every recorded reader receives the instance as an argument.
// Delete when no reader needs this registration.
registerAdapterManager(composition.provideAdapterManager());

// Migrations in `versions/next` are recorded under the minor that a minor release
// would cut from this version, such as 6.83 for 6.82.1-rc.0. A release moves them into
// the folder with that name, which tools/scripts/release/next-migrations.ts computes
// in the same way. A different result here makes them run again.
const nextMinor = semver.inc(ghostVersion.original, 'minor');
if (!nextMinor) {
  throw new Error(`Invalid Ghost version: ${ghostVersion.original}`);
}

export default defineConfig({
  currentVersion: ghostVersion.safe,
  nextVersion: `${semver.major(nextMinor)}.${semver.minor(nextMinor)}`,
  // The same knex options Ghost connects with, so migrations run with the app's client settings.
  database: configure(config.get('database')),
  migrationPath: config.get('paths:migrationPath'),
});
