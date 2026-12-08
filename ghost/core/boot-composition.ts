// The object bootstrap passes core/boot.js. Type-only: importing this file
// loads nothing. It is apart from site-dependencies.ts, which every service
// root imports, because it names types only boot needs, such as Better Auth's.
import type { Logger } from '#foundation/logging';
import type { GhostAuth } from './server/auth/better-auth';
import type { GhostAdapterManager, GhostEventBus, SharedDependencies } from './site-dependencies';

/**
 * The one object bootstrap passes `core/boot.js`. Each member builds or returns
 * one thing, and boot calls it at the phase where that becomes valid: the
 * logger only after config has loaded, for example. Functions rather than
 * built instances, so bootstrap builds nothing before boot asks. The object
 * goes no further than `core/boot.js`.
 */
export interface BootComposition {
  /** Returns this thread's logger. Boot calls it first, after config has loaded. */
  provideLogger(): Logger;
  /** Returns Ghost's adapter manager. Boot calls it right after the logger and validates it later. */
  provideAdapterManager(): GhostAdapterManager;
  /**
   * Returns Ghost's typed event bus. Boot calls it before `initCore`, and on each
   * later boot in the process, which clears the subscribers before registering
   * them again. Every call returns the same bus.
   */
  provideEventBus(): GhostEventBus;
  /**
   * Starts the shared modules and returns their public interfaces. Boot calls
   * it in initCore, before settings, and on each later boot in the process.
   */
  startShared(): Promise<SharedDependencies>;
  /**
   * Starts Better Auth and returns its instance. Boot calls it in initCore,
   * after settings and only under `auth:engine: better-auth`, and registers
   * the instance with Core's bridge. Every call returns the same instance.
   */
  startBetterAuth(): Promise<GhostAuth>;
}
