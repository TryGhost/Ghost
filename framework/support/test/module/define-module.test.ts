import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { describe, it, vi } from 'vitest';
import { defineModule } from '../../src/module/index.ts';

type Dependencies = { readonly prefix: string };

class Api {
  constructor(readonly prefix: string) {}
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// Records each hook call in order, with the instance it received.
function example({
  start,
  stop,
}: {
  start?: (api: Api, dependencies: Dependencies) => unknown;
  stop?: () => unknown;
} = {}) {
  const calls: string[] = [];
  const instances = new Set<Api>();
  const module = defineModule('Example', {
    create: (dependencies: Dependencies) => {
      calls.push(`create:${dependencies.prefix}`);
      const api = new Api(dependencies.prefix);
      instances.add(api);
      return api;
    },
    start: async (api, dependencies) => {
      calls.push(`start:${dependencies.prefix}`);
      instances.add(api);
      await start?.(api, dependencies);
    },
    stop: async (api) => {
      calls.push('stop');
      instances.add(api);
      await stop?.();
      calls.push('stopped');
    },
  });
  return { module, calls, instances };
}

describe('defineModule', function () {
  it('resolves with what create returned once start has finished', async function () {
    const gate = deferred();
    const { module, calls } = example({ start: () => gate.promise });

    const starting = module.start({ prefix: 'a' });
    let resolved = false;
    void starting.then(() => (resolved = true));
    // A full event-loop turn, so a start() that did not wait for the hook would have resolved.
    await setImmediate();
    assert.deepEqual(calls, ['create:a', 'start:a']);
    assert.equal(resolved, false);

    gate.resolve();
    const api = await starting;
    assert.ok(api instanceof Api);
    assert.equal(api.prefix, 'a');
  });

  it('shares one start between overlapping calls', async function () {
    const gate = deferred();
    const { module, calls } = example({ start: () => gate.promise });

    const first = module.start({ prefix: 'a' });
    const second = module.start({ prefix: 'b' });
    gate.resolve();

    assert.equal(await first, await second);
    assert.deepEqual(calls, ['create:a', 'start:a']);
  });

  it('returns the started module on a repeated start without running start again', async function () {
    const { module, calls } = example();

    const first = await module.start({ prefix: 'a' });
    const second = await module.start({ prefix: 'b' });

    assert.equal(first, second);
    assert.deepEqual(calls, ['create:a', 'start:a']);
  });

  it('keeps nothing from a failed start, stops it, and retries on the same instance', async function () {
    let fail = true;
    const { module, calls, instances } = example({
      start: () => {
        if (fail) {
          throw new Error('start failed');
        }
      },
    });

    await assert.rejects(module.start({ prefix: 'a' }), { message: 'start failed' });
    assert.deepEqual(calls, ['create:a', 'start:a', 'stop', 'stopped']);

    fail = false;
    const api = await module.start({ prefix: 'b' });
    assert.deepEqual(calls, ['create:a', 'start:a', 'stop', 'stopped', 'start:b']);
    assert.equal(api.prefix, 'a');
    assert.equal(instances.size, 1);
  });

  it('shares a failed start between overlapping calls', async function () {
    const gate = deferred();
    const { module, calls } = example({
      start: async () => {
        await gate.promise;
        throw new Error('start failed');
      },
    });

    const first = module.start({ prefix: 'a' });
    const second = module.start({ prefix: 'b' });
    gate.resolve();

    await assert.rejects(first, { message: 'start failed' });
    await assert.rejects(second, { message: 'start failed' });
    assert.deepEqual(calls, ['create:a', 'start:a', 'stop', 'stopped']);
  });

  it('rejects with the start failure when cleanup also fails, keeping the cleanup failure', async function () {
    const startError = new Error('start failed');
    const cleanupError = new Error('stop failed');
    const module = defineModule('Example', {
      create: () => new Api('a'),
      start: () => {
        throw startError;
      },
      stop: () => {
        throw cleanupError;
      },
    });

    const error = await module.start().then(
      () => assert.fail('start() resolved'),
      (rejection: unknown) => rejection,
    );
    assert.equal(error, startError);
    assert.equal((error as { suppressed?: unknown }).suppressed, cleanupError);
  });

  const locks: [string, (error: Error) => Error][] = [
    ['frozen', Object.freeze],
    ['non-extensible', Object.preventExtensions],
    ['sealed', Object.seal],
  ];
  for (const [kind, lock] of locks) {
    it(`rejects with a ${kind} start failure unchanged when cleanup also fails`, async function () {
      const startError = lock(new Error('start failed'));
      const module = defineModule('Example', {
        create: () => new Api('a'),
        start: () => Promise.reject(startError),
        stop: () => Promise.reject(new Error('stop failed')),
      });

      await assert.rejects(module.start(), (error) => error === startError);
      assert.equal('suppressed' in startError, false);
    });
  }

  it('rejects with a proxied start failure whose defineProperty trap throws', async function () {
    const startError = new Proxy(new Error('start failed'), {
      defineProperty() {
        throw new Error('trap failed');
      },
    });
    const module = defineModule('Example', {
      create: () => new Api('a'),
      start: () => Promise.reject(startError),
      stop: () => Promise.reject(new Error('stop failed')),
    });

    await assert.rejects(module.start(), (error) => error === startError);
  });

  it('rejects with a non-object start failure unchanged when cleanup also fails', async function () {
    const module = defineModule('Example', {
      create: () => new Api('a'),
      start: () => Promise.reject('start failed'),
      stop: () => Promise.reject(new Error('stop failed')),
    });

    await assert.rejects(module.start(), (error) => error === 'start failed');
  });

  it('reruns create after create fails', async function () {
    let fail = true;
    const create = vi.fn((dependencies: Dependencies) => {
      if (fail) {
        throw new Error('create failed');
      }
      return new Api(dependencies.prefix);
    });
    const stop = vi.fn();
    const module = defineModule('Example', { create, stop });

    await assert.rejects(module.start({ prefix: 'a' }), { message: 'create failed' });
    // Nothing was created, so there is nothing to stop.
    assert.equal(stop.mock.calls.length, 0);

    fail = false;
    assert.equal((await module.start({ prefix: 'b' })).prefix, 'b');
    assert.equal(create.mock.calls.length, 2);
  });

  it('does not stop again after a failed start', async function () {
    const { module, calls } = example({
      start: () => {
        throw new Error('start failed');
      },
    });

    await assert.rejects(module.start({ prefix: 'a' }));
    await module.stop();

    assert.deepEqual(calls, ['create:a', 'start:a', 'stop', 'stopped']);
  });

  it('does nothing when stopped before it has started', async function () {
    const { module, calls } = example();

    await module.stop();

    assert.deepEqual(calls, []);
  });

  it('stops once and starts again on the same instance after stop', async function () {
    const { module, calls, instances } = example();

    const first = await module.start({ prefix: 'a' });
    await module.stop();
    await module.stop();
    const second = await module.start({ prefix: 'b' });

    assert.equal(first, second);
    assert.equal(instances.size, 1);
    assert.deepEqual(calls, ['create:a', 'start:a', 'stop', 'stopped', 'start:b']);
  });

  it('stops a module that is still starting once its start finishes', async function () {
    const gate = deferred();
    const { module, calls } = example({ start: () => gate.promise });

    const starting = module.start({ prefix: 'a' });
    const stopping = module.stop();
    gate.resolve();
    await starting;
    await stopping;

    assert.deepEqual(calls, ['create:a', 'start:a', 'stop', 'stopped']);
    await module.start({ prefix: 'b' });
    assert.deepEqual(calls, ['create:a', 'start:a', 'stop', 'stopped', 'start:b']);
  });

  it('resolves a stop during a start that fails without stopping again', async function () {
    const gate = deferred();
    const { module, calls } = example({
      start: async () => {
        await gate.promise;
        throw new Error('start failed');
      },
    });

    const starting = module.start({ prefix: 'a' });
    const stopping = module.stop();
    gate.resolve();
    await assert.rejects(starting, { message: 'start failed' });
    await stopping;

    assert.deepEqual(calls, ['create:a', 'start:a', 'stop', 'stopped']);
  });

  it('makes overlapping stops wait for the stop hook, which runs once', async function () {
    const gate = deferred();
    const { module, calls } = example({ stop: () => gate.promise });
    await module.start({ prefix: 'a' });

    let stopped = 0;
    const stops = [module.stop(), module.stop()].map((stop) => stop.then(() => (stopped += 1)));
    await setImmediate();
    assert.equal(stopped, 0);

    gate.resolve();
    await Promise.all(stops);
    assert.equal(stopped, 2);
    assert.deepEqual(calls, ['create:a', 'start:a', 'stop', 'stopped']);
  });

  it('waits for a stop in progress before starting again', async function () {
    const gate = deferred();
    const { module, calls } = example({ stop: () => gate.promise });
    const first = await module.start({ prefix: 'a' });

    const stopping = module.stop();
    const restarting = module.start({ prefix: 'b' });
    await setImmediate();
    assert.deepEqual(calls, ['create:a', 'start:a', 'stop']);

    gate.resolve();
    await stopping;
    assert.equal(await restarting, first);
    assert.deepEqual(calls, ['create:a', 'start:a', 'stop', 'stopped', 'start:b']);
  });

  it('stops a start that was called during an earlier stop', async function () {
    const gate = deferred();
    const { module, calls } = example({ stop: () => gate.promise });
    await module.start({ prefix: 'a' });

    const first = module.stop();
    const restarting = module.start({ prefix: 'b' });
    const second = module.stop();
    gate.resolve();
    await Promise.all([first, restarting, second]);

    assert.deepEqual(calls, [
      'create:a',
      'start:a',
      'stop',
      'stopped',
      'start:b',
      'stop',
      'stopped',
    ]);
  });

  it('starts again after a stop hook fails', async function () {
    const { module, calls } = example({
      stop: () => {
        throw new Error('stop failed');
      },
    });
    await module.start({ prefix: 'a' });

    await assert.rejects(module.stop(), { message: 'stop failed' });
    await module.start({ prefix: 'b' });

    assert.deepEqual(calls, ['create:a', 'start:a', 'stop', 'start:b']);
  });

  it('runs a start and a stop queued behind a stop that fails', async function () {
    const gate = deferred();
    const { module, calls } = example({
      stop: async () => {
        await gate.promise;
        throw new Error('stop failed');
      },
    });
    await module.start({ prefix: 'a' });

    const failing = module.stop();
    const restarting = module.start({ prefix: 'b' });
    const second = module.stop();
    gate.resolve();

    await assert.rejects(failing, { message: 'stop failed' });
    await restarting;
    await assert.rejects(second, { message: 'stop failed' });
    assert.deepEqual(calls, ['create:a', 'start:a', 'stop', 'start:b', 'stop']);
  });

  it('keeps a newer start when an older one fails after a stop', async function () {
    const gate = deferred();
    let fail = true;
    const { module } = example({
      start: async () => {
        if (fail) {
          fail = false;
          await gate.promise;
          throw new Error('start failed');
        }
      },
    });

    const failing = module.start({ prefix: 'a' });
    const stopping = module.stop();
    const restarting = module.start({ prefix: 'b' });
    gate.resolve();
    await assert.rejects(failing, { message: 'start failed' });
    await stopping;
    const api = await restarting;

    // The failed start did not clear the newer one, so this call shares it.
    assert.equal(module.start({ prefix: 'c' }), restarting);
    assert.equal(api.prefix, 'a');
  });

  it('works without start and stop hooks', async function () {
    const module = defineModule('Example', {
      create: (dependencies: Dependencies) => new Api(dependencies.prefix),
    });

    const api = await module.start({ prefix: 'a' });
    await module.stop();

    assert.equal(await module.start({ prefix: 'b' }), api);
  });

  it('rejects a create that returns a promise at runtime', async function () {
    // A JavaScript caller can get past the type that rejects this.
    const create = (() => Promise.reject(new Error('never awaited'))) as unknown as () => Api;
    const start = vi.fn();
    const module = defineModule('Example', { create, start });

    await assert.rejects(module.start({}), {
      name: 'IncorrectUsageError',
      message:
        'Example create() returned a promise. create must be synchronous; await in start instead.',
    });
    assert.equal(start.mock.calls.length, 0);
  });

  it('rejects a create that returns a promise-like value at runtime', async function () {
    const then = vi.fn();
    const create = (() => ({ then })) as unknown as () => Api;
    const module = defineModule('Example', { create });

    await assert.rejects(module.start({}), { name: 'IncorrectUsageError' });
    assert.equal(then.mock.calls.length, 0);
  });

  it('keeps no state outside the module, so a second copy of the helper builds a second instance', async function () {
    // Simulates a source and a compiled copy of one module loaded in one thread.
    vi.resetModules();
    const copy = await import('../../src/module/index.ts');
    assert.notEqual(copy.defineModule, defineModule);

    const create = vi.fn((dependencies: Dependencies) => new Api(dependencies.prefix));
    const original = defineModule('Example', { create });
    const duplicate = copy.defineModule('Example', { create });

    const first = await original.start({ prefix: 'a' });
    const second = await duplicate.start({ prefix: 'a' });

    assert.notEqual(first, second);
    assert.equal(create.mock.calls.length, 2);
  });
});
