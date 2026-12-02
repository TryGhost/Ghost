import { provideLogger } from './logging';

/** The parts of Ghost to start, as `core/boot.js` accepts them. */
export interface BootOptions {
  backend?: boolean;
  frontend?: boolean;
  server?: boolean;
}

/**
 * Starts Ghost. The service boot in `core/boot.js` still runs every phase, so
 * the options, result and failure handling are exactly its own. Bootstrap
 * hands it the logging composition, which its first phase calls after config
 * has loaded.
 */
export function boot(options?: BootOptions): Promise<unknown> {
  // Required on call, so importing bootstrap starts nothing.
  const bootGhost: (
    options: BootOptions & { provideLogger: typeof provideLogger },
  ) => Promise<unknown> = require('../core/boot');
  return bootGhost({ ...options, provideLogger });
}
