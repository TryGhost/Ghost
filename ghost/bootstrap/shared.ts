import type { SharedDependencies } from '../core/site-dependencies';
import { limits } from '../shared/limits';
import { mail } from '../shared/mail';
import type { MailDependencies } from '../shared/mail';
import { provideLogger } from './logging';

// The shared modules this thread starts. They live on globalThis, which each
// worker thread has its own of, under a Symbol.for key: a source and a compiled
// copy of this file each import their own copy of every module, and only the
// copies the first one recorded are started, so the thread has one instance.
const modulesKey = Symbol.for('ghost/bootstrap/shared:modules');
type ModulesSlot = {
  [modulesKey]?: { readonly limits: typeof limits; readonly mail: typeof mail };
};

/**
 * The mail module's dependencies: getters over Ghost's managed-email config,
 * its senders and its address validation. Each reads config or settings when
 * the sender policy calls it, at send time, so starting the module, which runs
 * before settings load, reads nothing.
 */
function mailDependencies(): MailDependencies {
  const config = require('../core/shared/config');
  // Settings helpers read the settings cache, so load them only when a getter is called.
  const settingsHelpers = () => require('../core/server/services/settings-helpers');

  return {
    logging: provideLogger(),
    getManagedEmailEnabled: () => config.get('hostSettings:managedEmail:enabled') ?? false,
    getSendingDomain: () => config.get('hostSettings:managedEmail:sendingDomain') || null,
    getFallbackDomain: () => config.get('hostSettings:managedEmail:fallbackDomain') || null,
    getDefaultEmail: () => settingsHelpers().getDefaultEmail(),
    getFallbackEmail: () => config.get('hostSettings:managedEmail:fallbackAddress') || null,
    getMembersSupportAddress: () => settingsHelpers().getMembersSupportAddress(),
    isValidEmailAddress: (emailAddress) => require('@tryghost/validator').isEmail(emailAddress),
  };
}

/**
 * The shared phase. Starts Ghost's shared modules with their dependencies and
 * returns their public interfaces, which boot adds to the site dependencies.
 * `core/boot.js` calls it in `initCore`, before settings.
 *
 * Each call starts the modules again, so limits reads config again, as each
 * boot did before: Ghost boots more than once in one test process, and a test
 * that changes host config calls this to reload it. Every call returns the
 * same instances.
 */
export async function startShared(): Promise<SharedDependencies> {
  const modules = ((globalThis as ModulesSlot)[modulesKey] ??= { limits, mail });

  await modules.limits.stop();
  const limitService = await modules.limits.start({
    config: require('../core/shared/config'),
    db: require('../core/server/data/db'),
    logging: provideLogger(),
  });

  // The sender policy reads its config and settings at send time, so the
  // dependencies of the first start serve every later one.
  const mailInterface = await modules.mail.start(mailDependencies());

  return { limits: limitService, mail: mailInterface };
}
