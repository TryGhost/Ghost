/**
 * Wraps an async function so it runs at most one invocation at a time, with at
 * most one additional invocation queued.
 *
 * Possible states:
 *
 * - idle: nothing is running
 * - running: function is active, nothing is queued
 * - running + queued: function is active, another invocation enqueued
 *
 * Errors are silently swallowed.
 *
 * The inner function returns the promise of the invocation in progress when it
 * is called. Callers during one invocation share its promise, which resolves
 * once that invocation has finished and started any queued one, without
 * waiting for the queued invocation. Callers during the queued invocation
 * receive its own promise.
 */
export const oneAtATime = (fn: () => PromiseLike<unknown>): (() => Promise<void>) => {
  let promise: null | Promise<void> = null;
  let queued = false;

  const run = async () => {
    try {
      await fn();
    } catch {
      // noop
    }

    if (queued) {
      queued = false;
      promise = run();
    } else {
      promise = null;
    }
  };

  return () => {
    if (promise) {
      queued = true;
    } else {
      promise = run();
    }
    return promise;
  };
};
