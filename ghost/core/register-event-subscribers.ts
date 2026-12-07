import type { GhostEventBus } from './shared/event-bus';

export interface RegisterInInitCoreDependencies {
  eventBus: GhostEventBus;
}

export interface RegisterInInitServicesDependencies {
  eventBus: GhostEventBus;
}

/**
 * Registers typed event subscribers that need only what `initCore` has ready.
 *
 * `boot.js` calls this at the end of `initCore`, so a subscriber registered here hears every
 * event emitted from `initServices` onwards.
 */
export function registerInInitCore(_deps: RegisterInInitCoreDependencies): void {
  // No subscribers yet.
}

/**
 * Registers typed event subscribers that belong to services initialized in `initServices`.
 *
 * `boot.js` calls this after every service's `init()` has finished. A subscriber registered
 * here misses any event emitted earlier in `initServices`, so check whether the event is
 * emitted during boot before registering its subscriber here.
 */
export function registerInInitServices(_deps: RegisterInInitServicesDependencies): void {
  // No subscribers yet.
}
