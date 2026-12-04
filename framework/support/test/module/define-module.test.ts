import assert from 'node:assert/strict';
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
function example({ start }: { start?: (api: Api, dependencies: Dependencies) => unknown } = {}) {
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
    stop: (api) => {
      calls.push('stop');
      instances.add(api);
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
    await Promise.resolve();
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
    assert.deepEqual(calls, ['create:a', 'start:a', 'stop']);

    fail = false;
    const api = await module.start({ prefix: 'b' });
    assert.deepEqual(calls, ['create:a', 'start:a', 'stop', 'start:b']);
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
    assert.deepEqual(calls, ['create:a', 'start:a', 'stop']);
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

    assert.deepEqual(calls, ['create:a', 'start:a', 'stop']);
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
    assert.deepEqual(calls, ['create:a', 'start:a', 'stop', 'start:b']);
  });

  it('stops a module that is still starting once its start finishes', async function () {
    const gate = deferred();
    const { module, calls } = example({ start: () => gate.promise });

    const starting = module.start({ prefix: 'a' });
    const stopping = module.stop();
    gate.resolve();
    await starting;
    await stopping;

    assert.deepEqual(calls, ['create:a', 'start:a', 'stop']);
    await module.start({ prefix: 'b' });
    assert.deepEqual(calls, ['create:a', 'start:a', 'stop', 'start:b']);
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

    assert.deepEqual(calls, ['create:a', 'start:a', 'stop']);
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
