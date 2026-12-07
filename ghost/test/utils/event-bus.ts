import type { EventBusTestHelpers } from '#support/events';
import type * as EventBusModule from '../../core/shared/event-bus';
import type { GhostEventBus } from '../../core/shared/event-bus';

// Ghost's runtime code loads `core/shared/event-bus` via CommonJS `require()`
// (under tsx in tests). Using `require()` here too guarantees test helpers
// interact with the same singleton instance rather than a separate Vite copy.
function loadEventBusModule(): typeof EventBusModule {
  return require('../../core/shared/event-bus');
}

export function getEventBus(): GhostEventBus {
  return loadEventBusModule().getInstance();
}

export function getEventBusForTests(): EventBusTestHelpers {
  return getEventBus().forTests();
}

export async function allSettledIfInitialized(): Promise<void> {
  const eventBusModule = loadEventBusModule();
  if (!eventBusModule.isInitialized()) {
    return;
  }

  await eventBusModule.getInstance().forTests().allSettled();
}
