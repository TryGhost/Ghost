import type { EventBusTestHelpers } from '#foundation/events';
import { provideEventBus } from '../../bootstrap/event-bus';
import type { GhostEventBus } from '../../core/site-dependencies';

// Bootstrap keeps the bus in a Symbol.for slot on globalThis, so this returns the bus
// boot built, whichever copy of the module loaded it.
export function getEventBus(): GhostEventBus {
  return provideEventBus();
}

export function getEventBusForTests(): EventBusTestHelpers {
  return getEventBus().forTests();
}

/** Waits until every event emitted so far has been delivered and its handlers have settled. */
export async function allEventsSettled(): Promise<void> {
  await getEventBusForTests().allSettled();
}
