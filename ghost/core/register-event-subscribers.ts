import type { GhostEventBus } from './site-dependencies';

export interface RegisterInInitServicesDependencies {
  eventBus: GhostEventBus;
}

/**
 * Registers typed event subscribers that belong to services initialized in `initServices`.
 *
 * `boot.js` calls this in `initServices` once the subscribers' dependencies have initialized
 * and before jobs start. A subscriber registered here misses any event emitted earlier in
 * boot, so check whether the event is emitted during boot before registering its subscriber here.
 */
export function registerInInitServices(_dependencies: RegisterInInitServicesDependencies): void {
  // No event has a subscriber yet.
}
