import type { Promisable } from 'type-fest';

/**
 * Run a function and completely ignore the results.
 */
export const fireAndForget = (fn: () => Promisable<unknown>): void => {
  try {
    void Promise.resolve(fn()).catch(() => {});
  } catch {
    // Ignore synchronous failures too.
  }
};
