import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { IncorrectUsageError } from '@tryghost/errors';
import sinon from 'sinon';
import { describe, expectTypeOf, it } from 'vitest';
import { defineService } from '../../src/service/index.ts';

// Stands in for whatever boot hands a root; Support does not know the type.
type Logger = { info(message: string): void };

// Promise.withResolvers, which the package's TypeScript lib does not declare.
function withResolvers() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe('defineService', function () {
  it('constructs only at init and reuses the ready instance', async function () {
    const instance = {};
    const create = sinon.stub().returns(instance);
    const root = defineService('Example', create);

    assert.deepEqual(Object.keys(root).sort(), ['init', 'service', 'stop']);
    sinon.assert.notCalled(create);
    assert.throws(() => root.service, {
      name: 'IncorrectUsageError',
      message: 'Example used before init(). Call init() from boot first.',
    });

    const startup = root.init();
    // Preserve boot ordering: a synchronous factory runs as init is called.
    sinon.assert.calledOnce(create);
    await startup;
    assert.equal(root.service, instance);
    await root.init();
    assert.equal(root.service, instance);
    sinon.assert.calledOnce(create);
  });

  it('builds from the dependencies boot passes to the first init', async function () {
    const logging: Logger = { info() {} };
    type Dependencies = { readonly logging: Logger };
    const root = defineService('Example', ({ logging: logger }: Dependencies) => ({
      logger,
    }));

    expectTypeOf(root.init).parameters.toEqualTypeOf<[dependencies: Dependencies]>();
    await root.init({ logging });
    await root.init({ logging: Object.create(logging) });

    assert.equal(root.service.logger, logging);
  });

  it('makes init() take exactly the argument create declares', function () {
    const create = (logging: Logger) => {
      const takes = defineService('Example', ({ logging: logger }: { logging: Logger }) => logger);
      // @ts-expect-error A root whose create takes dependencies cannot be initialized without them.
      void takes.init();
      // @ts-expect-error Nor with dependencies of another shape.
      void takes.init({ config: {} });
      const lifecycle = defineService('Example', {
        create: ({ logging: logger }: { logging: Logger }) => logger,
        start() {},
      });
      // @ts-expect-error A lifecycle's create follows the same rule.
      void lifecycle.init();
      void lifecycle.init({ logging });
      const none = defineService('Example', () => ({}));
      // @ts-expect-error A root whose create takes nothing is initialized with nothing.
      void none.init({ logging });
    };
    // Only the types are under test; nothing here runs.
    assert.equal(typeof create, 'function');
  });

  it('exposes typed extras without constructing the service or evaluating its getter', async function () {
    const instance = { value: 42 };
    const create = sinon.stub().returns(instance);
    const isAvailable = sinon.stub<[], boolean>().returns(true);
    const extras = { isAvailable };
    const root = defineService('Example', create, extras);

    expectTypeOf(root.extras).toEqualTypeOf<typeof extras>();
    assert.deepEqual(Object.keys(root).sort(), ['extras', 'init', 'service', 'stop']);
    assert.equal(root.extras, extras);
    assert.equal(typeof Object.getOwnPropertyDescriptor(root, 'service')?.get, 'function');
    assert.throws(() => root.service, IncorrectUsageError);
    sinon.assert.notCalled(create);
    sinon.assert.notCalled(isAvailable);
    assert.equal(root.extras.isAvailable(), true);
    sinon.assert.notCalled(create);

    await root.init();
    assert.equal(root.service, instance);
    assert.equal(root.extras, extras);
  });

  it('rejects an asynchronous create in both forms', function () {
    const check = (flag: boolean) => {
      // @ts-expect-error create must be synchronous; await in start instead.
      defineService('Example', async () => ({}));
      defineService('Example', {
        // @ts-expect-error The lifecycle form follows the same rule.
        create: async () => ({}),
      });
      // @ts-expect-error A create that returns a promise without async is still asynchronous.
      defineService('Example', () => Promise.resolve({}));
      defineService('Example', {
        // @ts-expect-error A union that includes a promise is too.
        create: () => (flag ? { value: 1 } : Promise.resolve({ value: 1 })),
      });
      defineService(
        'Example',
        // @ts-expect-error Extras do not change the rule.
        async () => ({}),
        { isAvailable: () => true },
      );

      // A service may hold a promise, as long as it is not one; start can await it.
      const holdsPromise = defineService('Example', {
        create: () => ({ ready: Promise.resolve() }),
        start: async (service) => {
          await service.ready;
        },
      });
      expectTypeOf(holdsPromise.service).toEqualTypeOf<{ ready: Promise<void> }>();
      // A synchronous union and a wide hook parameter are fine.
      const union = defineService('Example', {
        create: () => (flag ? { value: 1 } : null),
        stop: (_service: object | null) => {},
      });
      expectTypeOf(union.service).toEqualTypeOf<{ value: number } | null>();
    };
    // Only the types are under test; nothing here runs.
    assert.equal(typeof check, 'function');
  });

  it('shares one pending initialization between callers', async function () {
    const ready = withResolvers();
    const instance = {};
    const create = sinon.stub<[], object>().returns(instance);
    const root = defineService('Example', { create, start: () => ready.promise });
    const startup = root.init();
    let finished = false;
    const completion = startup.then(() => {
      finished = true;
    });

    try {
      assert.equal(root.init(), startup);
      await setImmediate();
      sinon.assert.calledOnce(create);
      assert.equal(finished, false);
      assert.throws(() => root.service, IncorrectUsageError);
    } finally {
      ready.resolve();
      await Promise.allSettled([startup, completion]);
    }
    await startup;
    assert.equal(root.service, instance);
  });

  it('rejects with a synchronous construction error and permits a later retry', async function () {
    const failure = new Error('Construction failed');
    const instance = {};
    const create = sinon.stub().onFirstCall().throws(failure).onSecondCall().returns(instance);
    const root = defineService('Example', create);

    await assert.rejects(root.init(), (error) => error === failure);
    assert.throws(() => root.service, IncorrectUsageError);
    await root.init();
    assert.equal(root.service, instance);
    sinon.assert.calledTwice(create);
  });

  it('rejects a create typed as any that returns a promise and calls create again on a later init', async function () {
    const instance = {};
    // CommonJS roots return `any`, which hides a promise from the types.
    const create = sinon
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the case under test.
      .stub<[], any>()
      .onFirstCall()
      .returns(Promise.resolve(instance))
      .onSecondCall()
      .returns(instance);
    const root = defineService('Example', create);

    await assert.rejects(root.init(), {
      name: 'IncorrectUsageError',
      message:
        'Example create() returned a promise. create must be synchronous; await in start instead.',
    });
    assert.throws(() => root.service, IncorrectUsageError);

    await root.init();
    assert.equal(root.service, instance);
    sinon.assert.calledTwice(create);
  });

  it('leaves no unhandled rejection when the promise create returned rejects', async function () {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    const start = sinon.stub();
    const root = defineService('Example', {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- hides the promise from the types.
      create: (): any => Promise.reject(new Error('Construction failed')),
      start,
    });
    process.on('unhandledRejection', onUnhandled);

    try {
      await assert.rejects(root.init(), IncorrectUsageError);
      await setImmediate();
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }

    assert.deepEqual(unhandled, []);
    sinon.assert.notCalled(start);
    assert.throws(() => root.service, IncorrectUsageError);
  });

  it('rejects every pending caller with the start error and publishes the same instance on retry', async function () {
    const ready = withResolvers();
    const failure = new Error('Startup failed');
    const instance = {};
    const create = sinon.stub<[], object>().returns(instance);
    const start = sinon
      .stub<[object], Promise<void> | undefined>()
      .onFirstCall()
      .returns(ready.promise);
    const root = defineService('Example', { create, start });
    const first = root.init();
    const second = root.init();
    const failures = Promise.all([
      assert.rejects(first, (error) => error === failure),
      assert.rejects(second, (error) => error === failure),
    ]);

    ready.reject(failure);
    await failures;
    assert.throws(() => root.service, IncorrectUsageError);
    await root.init();
    assert.equal(root.service, instance);
    sinon.assert.calledOnce(create);
    sinon.assert.calledTwice(start);
  });

  describe('lifecycle hooks', function () {
    it('publishes the instance only after start resolves', async function () {
      const instance = { value: 42 };
      const started = withResolvers();
      const create = sinon.stub().returns(instance);
      const start = sinon.stub().returns(started.promise);
      const root = defineService('Example', {
        create: () => create() as typeof instance,
        start: (service) => {
          expectTypeOf(service).toEqualTypeOf<typeof instance>();
          return start(service);
        },
      });
      expectTypeOf<typeof root.service>().toEqualTypeOf<typeof instance>();

      const startup = root.init();
      // Preserve boot ordering: a synchronous factory still runs as init is called.
      sinon.assert.calledOnce(create);
      try {
        await setImmediate();
        sinon.assert.calledOnceWithExactly(start, instance);
        assert.throws(() => root.service, IncorrectUsageError);
      } finally {
        started.resolve();
        await startup;
      }
      assert.equal(root.service, instance);
    });

    it('stops the started instance once and keeps it readable', async function () {
      const instance = {};
      const stop = sinon.stub();
      const root = defineService('Example', { create: () => instance, stop });

      await root.stop();
      sinon.assert.notCalled(stop);

      await root.init();
      await Promise.all([root.stop(), root.stop()]);
      sinon.assert.calledOnceWithExactly(stop, instance);
      assert.equal(root.service, instance);

      await root.stop();
      sinon.assert.calledOnce(stop);
    });

    it('starts the same instance again when init follows stop', async function () {
      const instance = {};
      const create = sinon.stub().returns(instance);
      const start = sinon.stub();
      const stop = sinon.stub();
      const root = defineService('Example', { create, start, stop });

      await root.init();
      await root.init();
      sinon.assert.calledOnce(start);
      await root.stop();
      await root.init();

      sinon.assert.calledOnce(create);
      sinon.assert.calledTwice(start);
      sinon.assert.alwaysCalledWithExactly(start, instance);
      sinon.assert.callOrder(create, start, stop, start);
      assert.equal(root.service, instance);
    });

    it('cleans up a failed start with stop and retries start without creating again', async function () {
      const failure = new Error('Start failed');
      const instance = {};
      const create = sinon.stub().returns(instance);
      const start = sinon.stub().onFirstCall().rejects(failure);
      const stop = sinon.stub();
      const root = defineService('Example', { create, start, stop });

      await assert.rejects(root.init(), (error) => error === failure);
      sinon.assert.calledOnceWithExactly(stop, instance);
      assert.throws(() => root.service, IncorrectUsageError);

      // The failed start was already cleaned up, so there is nothing left to stop.
      await root.stop();
      sinon.assert.calledOnce(stop);

      await root.init();
      assert.equal(root.service, instance);
      sinon.assert.calledOnce(create);
      sinon.assert.calledTwice(start);
      sinon.assert.calledOnce(stop);
    });

    it('rejects stop with the hook error and permits a later restart', async function () {
      const failure = new Error('Stop failed');
      const start = sinon.stub();
      const stop = sinon.stub().onFirstCall().rejects(failure);
      const root = defineService('Example', { create: () => ({}), start, stop });

      await root.init();
      await assert.rejects(root.stop(), (error) => error === failure);
      await root.init();
      sinon.assert.calledTwice(start);
      await root.stop();
      sinon.assert.calledTwice(stop);
    });

    it('gives a root without hooks a stop that neither fails nor creates again', async function () {
      const instance = {};
      const create = sinon.stub().returns(instance);
      const root = defineService('Example', create);

      await root.init();
      await root.stop();
      await root.init();
      assert.equal(root.service, instance);
      sinon.assert.calledOnce(create);
    });
  });
});
