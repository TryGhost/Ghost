import type { BootComposition } from '../core/boot-composition';
import { provideAdapterManager } from './adapters';
import { startBetterAuth } from './better-auth';
import { provideConfig } from './config';
import { provideLogger } from './logging';
import { provideMetrics } from './metrics';
import { providePrometheusClient } from './prometheus';
import { startShared } from './shared';

/** The parts of Ghost to start, as `core/boot.js` accepts them. */
export interface BootOptions {
  backend?: boolean;
  frontend?: boolean;
  server?: boolean;
}

/**
 * What bootstrap hands `core/boot.js`: one function per thing it builds, which
 * boot calls at the phase where it becomes valid. Core declares the type.
 * Test setup uses the same functions to provide what boot would.
 */
export const composition = {
  provideConfig,
  provideLogger,
  provideMetrics,
  provideAdapterManager,
  providePrometheusClient,
  startShared,
  startBetterAuth,
} satisfies BootComposition;

/**
 * Starts Ghost. The service boot in `core/boot.js` still runs every phase, so
 * the options, result and failure handling are exactly its own. Bootstrap
 * adds its `composition`, which boot calls from its first phase, starting
 * with config, to build the site dependencies it hands its services.
 */
export function boot(options?: BootOptions): Promise<unknown> {
  // Transitional: exists until bootstrap runs the boot phases itself.
  // Delete when bootstrap owns those phases; only this delegation goes, not boot().
  // Required on call, so importing bootstrap starts nothing.
  const bootGhost: (
    options: BootOptions & { composition: BootComposition },
  ) => Promise<unknown> = require('../core/boot');
  return bootGhost({ ...options, composition });
}
