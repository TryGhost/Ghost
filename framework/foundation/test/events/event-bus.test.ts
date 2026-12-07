import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';
import errors from '@tryghost/errors';
import { describe, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod';
import {
  defineEvent,
  opaque,
  type EventHandler,
  type SerializableEvent,
} from '@tryghost/support/events';
import {
  EventBus,
  type AfterCommitFn,
  type EventBusTransaction,
  type InTransactionEventHandler,
} from '../../src/events/index.ts';

function createAfterCommit(): AfterCommitFn {
  return (transacting, fn, onFailure) => {
    if (!transacting) {
      return fn();
    }

    const chain: EventBusTransaction[] = [];
    for (let current: EventBusTransaction | undefined = transacting; current;) {
      chain.push(current);
      current = current.parentTransaction;
    }

    Promise.all(chain.map((tx) => tx.executionPromise))
      .then(() => fn())
      .catch(onFailure);

    return undefined;
  };
}

function createDeferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createBus(overrides?: {
  loggerError?: (...args: unknown[]) => void;
  loggerWarn?: (...args: unknown[]) => void;
  afterCommit?: AfterCommitFn;
  testHelpers?: boolean;
}) {
  const loggerError = vi.fn(overrides?.loggerError ?? (() => {}));
  const loggerWarn = vi.fn(overrides?.loggerWarn ?? (() => {}));
  const afterCommitImpl = overrides?.afterCommit ?? createAfterCommit();
  const afterCommitSpy = vi.fn();
  const afterCommit: AfterCommitFn = (transacting, fn, onFailure) => {
    afterCommitSpy(transacting, fn, onFailure);
    return afterCommitImpl(transacting, fn, onFailure);
  };
  const bus = new EventBus({
    logger: { error: loggerError, warn: loggerWarn },
    afterCommit,
    testHelpers: overrides && 'testHelpers' in overrides ? overrides.testHelpers : true,
  });
  return { bus, loggerError, loggerWarn, afterCommit: afterCommitSpy };
}

const TestEvent = defineEvent({
  name: 'test.happened',
  schema: z.object({
    id: z.string(),
    count: z.number(),
  }),
});

describe('EventBus', function () {
  it('delivers synchronously before emit returns when no transaction is provided', function () {
    const { bus, afterCommit } = createBus();
    const trace: string[] = [];

    bus.register(TestEvent, {
      afterCommit: [
        (payload) => {
          trace.push(`handler:${payload.id}`);
        },
      ],
    });

    trace.push('before-emit');
    bus.emit(TestEvent, { id: 'sync-1', count: 1 });
    trace.push('after-emit');

    assert.deepEqual(trace, ['before-emit', 'handler:sync-1', 'after-emit']);
    assert.equal(afterCommit.mock.calls.length, 0);

    bus.emit(TestEvent, { id: 'sync-2', count: 2 }, { transacting: undefined });
    assert.deepEqual(trace, ['before-emit', 'handler:sync-1', 'after-emit', 'handler:sync-2']);
    assert.equal(afterCommit.mock.calls.length, 0);
  });

  it('defers delivery with transacting until the outermost commit and drops on rollback', async function () {
    const { bus, loggerError, loggerWarn, afterCommit } = createBus();
    const delivered: string[] = [];
    const handlerStarted = createDeferred<void>();
    const handlerDone = createDeferred<void>();

    bus.register(TestEvent, {
      afterCommit: [
        async (payload) => {
          delivered.push(`start:${payload.id}`);
          handlerStarted.resolve();
          await handlerDone.promise;
          delivered.push(`end:${payload.id}`);
        },
      ],
    });

    // Nested savepoint inside outer transaction: waits for outer commit.
    const outerTx = createDeferred<void>();
    const savepointTx = createDeferred<void>();
    const transacting: EventBusTransaction = {
      executionPromise: savepointTx.promise,
      parentTransaction: { executionPromise: outerTx.promise },
    };

    bus.emit(TestEvent, { id: 'tx-commit', count: 1 }, { transacting });
    assert.equal(afterCommit.mock.calls.length, 1);
    assert.deepEqual(delivered, []);

    // A whole event-loop turn drains every microtask, so nothing waiting only on the savepoint
    // could still be on its way.
    savepointTx.resolve();
    await setTimeout(0);
    assert.deepEqual(delivered, []);

    outerTx.resolve();
    const settled = bus.forTests().allSettled();
    let settledResolved = false;
    void settled.then(() => {
      settledResolved = true;
    });

    await handlerStarted.promise;
    await setTimeout(0);
    assert.deepEqual(delivered, ['start:tx-commit']);
    assert.equal(settledResolved, false);

    handlerDone.resolve();
    await settled;
    assert.deepEqual(delivered, ['start:tx-commit', 'end:tx-commit']);
    assert.equal(loggerError.mock.calls.length, 0);
    assert.equal(loggerWarn.mock.calls.length, 0);

    // Rolled back outer transaction drops delivery and logs failure at error level.
    const outerRollback = createDeferred<void>();
    const rollbackErr = new Error('rollback');
    bus.emit(
      TestEvent,
      { id: 'tx-rollback', count: 2 },
      { transacting: { executionPromise: outerRollback.promise } },
    );

    outerRollback.reject(rollbackErr);
    await bus.forTests().allSettled();

    assert.deepEqual(delivered, ['start:tx-commit', 'end:tx-commit']);
    assert.equal(loggerError.mock.calls.length, 1);
    assert.equal(loggerError.mock.calls[0]?.[1], rollbackErr);
    assert.equal(loggerWarn.mock.calls.length, 0);
  });

  it('starts subscribers in registration order without awaiting them or each other', async function () {
    const { bus } = createBus();
    const events: string[] = [];
    const d1 = createDeferred<void>();
    const d2 = createDeferred<void>();

    bus.register(TestEvent, {
      afterCommit: [
        async () => {
          events.push('start-1');
          await d1.promise;
          events.push('end-1');
        },
        async () => {
          events.push('start-2');
          await d2.promise;
          events.push('end-2');
        },
      ],
    });
    bus.register(TestEvent, {});
    bus.register(TestEvent, { afterCommit: [] });
    bus.forTests().subscribe(TestEvent, () => {
      events.push('sync-3');
    });

    bus.emit(TestEvent, { id: 'order', count: 1 });
    events.push('emit-returned');

    assert.deepEqual(events, ['start-1', 'start-2', 'sync-3', 'emit-returned']);

    d2.resolve();
    await d2.promise;
    assert.deepEqual(events, ['start-1', 'start-2', 'sync-3', 'emit-returned', 'end-2']);

    d1.resolve();
    await bus.forTests().allSettled();
    assert.deepEqual(events, ['start-1', 'start-2', 'sync-3', 'emit-returned', 'end-2', 'end-1']);
  });

  it('is a safe no-op when emitting an event with no subscribers', async function () {
    const { bus, loggerError, loggerWarn } = createBus();

    bus.emit(TestEvent, { id: 'nobody', count: 0 });
    await bus.forTests().allSettled();
    assert.equal(loggerError.mock.calls.length, 0);
    assert.equal(loggerWarn.mock.calls.length, 0);
  });

  it('isolates synchronous throws and async rejections and logs both at error level', async function () {
    const { bus, loggerError, loggerWarn } = createBus();
    const trace: string[] = [];
    const syncErr = new Error('sync boom');
    const asyncErr = new Error('async boom');

    bus.register(TestEvent, {
      afterCommit: [
        () => {
          trace.push('h1');
          throw syncErr;
        },
        async () => {
          trace.push('h2');
          await Promise.resolve();
          throw asyncErr;
        },
        () => {
          trace.push('h3');
        },
      ],
    });

    bus.emit(TestEvent, { id: 'err', count: 1 });
    trace.push('after-emit');

    // Sync throw in h1 did not stop h2 or h3 from starting before emit returned.
    assert.deepEqual(trace, ['h1', 'h2', 'h3', 'after-emit']);
    assert.equal(loggerError.mock.calls.length, 1);
    assert.equal(loggerError.mock.calls[0]?.[1], syncErr);

    await bus.forTests().allSettled();
    assert.equal(loggerError.mock.calls.length, 2);
    assert.equal(loggerError.mock.calls[1]?.[1], asyncErr);
    assert.equal(loggerWarn.mock.calls.length, 0);
  });

  it('validates with safeParse, logs invalid payloads at warn level, delivers the original reference, and supports test strict mode', function () {
    const { bus, loggerError, loggerWarn, afterCommit } = createBus();
    const received: unknown[] = [];

    bus.register(TestEvent, {
      afterCommit: [
        (payload) => {
          received.push(payload);
        },
      ],
    });

    const validWithExtra = { id: 'ok', count: 1, extra: 'kept' };
    // Exact original reference (including unknown properties not in schema) is delivered.
    bus.emit(TestEvent, validWithExtra);
    assert.equal(received[0], validWithExtra);
    assert.equal(loggerError.mock.calls.length, 0);
    assert.equal(loggerWarn.mock.calls.length, 0);

    const invalidPayload = { id: 123, count: 'bad' } as unknown as { id: string; count: number };
    bus.emit(TestEvent, invalidPayload);
    assert.equal(loggerWarn.mock.calls.length, 1);
    assert.equal(loggerError.mock.calls.length, 0);
    assert.equal(received[1], invalidPayload);

    // Strict validation mode throws synchronously without calling subscribers/afterCommit.
    bus.forTests().setThrowOnValidationError(true);
    assert.throws(
      () => {
        bus.emit(TestEvent, invalidPayload, {
          transacting: { executionPromise: Promise.resolve() },
        });
      },
      (err) => err instanceof z.ZodError,
    );
    assert.equal(received.length, 2);
    assert.equal(afterCommit.mock.calls.length, 0);

    bus.forTests().setThrowOnValidationError(false);
    bus.emit(TestEvent, invalidPayload);
    assert.equal(received.length, 3);
    assert.equal(loggerWarn.mock.calls.length, 2);
    assert.equal(loggerError.mock.calls.length, 0);
  });

  it('catches errors thrown by safeParse (async refinements or throwing getters), warns and still delivers, or rethrows in strict mode', function () {
    const { bus, loggerError, loggerWarn, afterCommit } = createBus();

    const AsyncRefinedEvent = defineEvent({
      name: 'test.async-refined',
      schema: z.object({
        id: z.string().refine(async () => true),
      }),
    });

    const asyncDelivered: unknown[] = [];
    bus.register(AsyncRefinedEvent, {
      afterCommit: [
        (payload) => {
          asyncDelivered.push(payload);
        },
      ],
    });

    const asyncPayload = { id: 'async-safe' };
    bus.emit(AsyncRefinedEvent, asyncPayload);
    assert.equal(asyncDelivered.length, 1);
    assert.equal(asyncDelivered[0], asyncPayload);
    assert.equal(loggerWarn.mock.calls.length, 1);
    assert.equal(loggerError.mock.calls.length, 0);

    // Throwing getter inside payload during safeParse traversal.
    const GetterEvent = defineEvent({
      name: 'test.getter',
      schema: z.object({
        id: z.string(),
      }),
    });

    const getterDelivered: unknown[] = [];
    bus.register(GetterEvent, {
      afterCommit: [
        (payload) => {
          getterDelivered.push(payload);
        },
      ],
    });

    const getterErr = new Error('getter exploded');
    const throwingPayload = {} as { id: string };
    Object.defineProperty(throwingPayload, 'id', {
      enumerable: true,
      get() {
        throw getterErr;
      },
    });

    bus.emit(GetterEvent, throwingPayload);
    assert.equal(getterDelivered.length, 1);
    assert.equal(getterDelivered[0], throwingPayload);
    assert.equal(loggerWarn.mock.calls.length, 2);
    assert.equal(loggerWarn.mock.calls[1]?.[1], getterErr);
    assert.equal(loggerError.mock.calls.length, 0);

    // In strict mode, errors thrown inside safeParse rethrow without delivering.
    bus.forTests().setThrowOnValidationError(true);
    assert.throws(
      () => {
        bus.emit(GetterEvent, throwingPayload, {
          transacting: { executionPromise: Promise.resolve() },
        });
      },
      (err) => err === getterErr,
    );
    assert.equal(getterDelivered.length, 1);
    assert.equal(afterCommit.mock.calls.length, 0);
  });

  it('clears all registered and subscribed handlers on clearSubscribers()', function () {
    const { bus } = createBus();
    let count = 0;

    bus.register(TestEvent, {
      afterCommit: [
        () => {
          count += 1;
        },
      ],
    });
    bus.forTests().subscribe(TestEvent, () => {
      count += 1;
    });

    bus.emit(TestEvent, { id: 'before', count: 1 });
    assert.equal(count, 2);

    bus.clearSubscribers();
    bus.emit(TestEvent, { id: 'after', count: 2 });
    assert.equal(count, 2);
  });

  it('exposes test helpers via forTests() only when testHelpers is true', async function () {
    const defaultBus = createBus({ testHelpers: undefined });
    assert.throws(
      () => defaultBus.bus.forTests(),
      (err) => err instanceof errors.IncorrectUsageError,
    );

    const disabledBus = createBus({ testHelpers: false });
    assert.throws(
      () => disabledBus.bus.forTests(),
      (err) => err instanceof errors.IncorrectUsageError,
    );

    const { bus } = createBus({ testHelpers: true });
    const helpers = bus.forTests();
    assert.equal(bus.forTests(), helpers);

    // Idle allSettled resolves immediately.
    await helpers.allSettled();

    // Tracks nested emits until all handlers settle.
    const nestedDone = createDeferred<void>();
    const NestedEvent = defineEvent({
      name: 'test.nested',
      schema: z.object({ ok: z.boolean() }),
    });

    helpers.subscribe(NestedEvent, async () => {
      await nestedDone.promise;
    });
    helpers.subscribe(TestEvent, () => {
      bus.emit(NestedEvent, { ok: true });
    });
    helpers.subscribe(TestEvent, () => {});

    bus.emit(TestEvent, { id: 'outer', count: 1 });
    let nestedSettled = false;
    const waiting = helpers.allSettled().then(() => {
      nestedSettled = true;
    });

    await setTimeout(0);
    assert.equal(nestedSettled, false);
    nestedDone.resolve();
    await waiting;
    assert.equal(nestedSettled, true);
  });

  it('settles allSettled() when afterCommit throws while scheduling', async function () {
    let throwOnSchedule = true;
    const schedulingError = new Error('scheduling failed');
    const fallback = createAfterCommit();
    const { bus } = createBus({
      afterCommit: (transacting, fn, onFailure) => {
        if (throwOnSchedule) {
          throw schedulingError;
        }
        return fallback(transacting, fn, onFailure);
      },
    });
    const seen: string[] = [];
    bus.register(TestEvent, { afterCommit: [(payload) => void seen.push(payload.id)] });
    const transacting = { executionPromise: Promise.resolve() };

    assert.throws(
      () => bus.emit(TestEvent, { id: 'first', count: 1 }, { transacting }),
      (err) => err === schedulingError,
    );

    // The failed schedule leaves nothing pending, so later work settles as normal.
    throwOnSchedule = false;
    bus.emit(TestEvent, { id: 'second', count: 2 }, { transacting });
    await bus.forTests().allSettled();
    assert.deepEqual(seen, ['second']);
  });

  it('supports test-only subscribe() and idempotent unsubscribe functions', function () {
    const { bus } = createBus();
    const helpers = bus.forTests();
    const calls: string[] = [];

    const sharedHandler = (payload: { id: string; count: number }) => {
      calls.push(`shared:${payload.id}`);
    };

    const unsubFirst = helpers.subscribe(TestEvent, sharedHandler);
    const unsubSecond = helpers.subscribe(TestEvent, sharedHandler);
    let unsubDynamic = (): void => {};
    unsubDynamic = helpers.subscribe(TestEvent, (payload) => {
      calls.push(`dynamic:${payload.id}`);
      unsubDynamic();
    });
    helpers.subscribe(TestEvent, (payload) => {
      calls.push(`tail:${payload.id}`);
    });

    bus.emit(TestEvent, { id: '1', count: 1 });
    assert.deepEqual(calls, ['shared:1', 'shared:1', 'dynamic:1', 'tail:1']);

    // Unsubscribing first registration leaves duplicate second registration intact; repeated call is no-op.
    unsubFirst();
    unsubFirst();

    bus.emit(TestEvent, { id: '2', count: 2 });
    assert.deepEqual(calls, ['shared:1', 'shared:1', 'dynamic:1', 'tail:1', 'shared:2', 'tail:2']);

    bus.clearSubscribers();
    // Safe no-op after clearSubscribers.
    unsubSecond();

    // Removing the final remaining subscriber removes the empty subscriber entry cleanly.
    const singleCalls: string[] = [];
    const unsubOnly = helpers.subscribe(TestEvent, (payload) => {
      singleCalls.push(payload.id);
    });
    unsubOnly();
    bus.emit(TestEvent, { id: '3', count: 3 });
    assert.deepEqual(singleCalls, []);
  });

  it('handles sync/async handler and transaction errors when testHelpers is disabled', async function () {
    const { bus, loggerError } = createBus({ testHelpers: false });
    const commitTx = createDeferred<void>();
    const rollbackTx = createDeferred<void>();
    let completedUntrackedAsync = false;

    bus.register(TestEvent, {
      afterCommit: [
        () => {
          throw new Error('untracked sync error');
        },
        async () => {
          await Promise.resolve();
          throw new Error('untracked async error');
        },
        async () => {
          await Promise.resolve();
          completedUntrackedAsync = true;
        },
      ],
    });

    bus.emit(
      TestEvent,
      { id: 'tx-untracked-commit', count: 1 },
      {
        transacting: { executionPromise: commitTx.promise },
      },
    );
    commitTx.resolve();

    bus.emit(
      TestEvent,
      { id: 'tx-untracked-rollback', count: 2 },
      {
        transacting: { executionPromise: rollbackTx.promise },
      },
    );
    rollbackTx.reject(new Error('untracked rollback'));

    await setTimeout(10);
    assert.equal(completedUntrackedAsync, true);
    assert.equal(loggerError.mock.calls.length, 3);
  });

  it('routes events by name across separate defineEvent instances', function () {
    const { bus } = createBus();
    const seen: string[] = [];

    const CopyA = defineEvent({
      name: 'shared.event',
      schema: z.object({ value: z.string() }),
    });
    const CopyB = defineEvent({
      name: 'shared.event',
      schema: z.object({ value: z.string() }),
    });

    bus.register(CopyA, {
      afterCommit: [(payload) => void seen.push(payload.value)],
    });

    bus.emit(CopyB, { value: 'across-copies' });
    assert.deepEqual(seen, ['across-copies']);
  });

  describe('inTransaction delivery', function () {
    const TxEvent = defineEvent({
      name: 'test.tx-happened',
      transactional: true,
      schema: z.object({
        id: z.string(),
        count: z.number(),
      }),
    });

    it('awaits inTransaction handlers sequentially with (trx, context, payload) then schedules afterCommit on outermost commit', async function () {
      const { bus, loggerError, loggerWarn, afterCommit } = createBus();
      const trace: string[] = [];
      const firstGate = createDeferred<void>();
      const secondGate = createDeferred<void>();
      const afterGate = createDeferred<void>();
      const thirdStarted = createDeferred<void>();
      const afterStarted = createDeferred<void>();

      const outerTx = createDeferred<void>();
      const savepointTx = createDeferred<void>();
      const transacting: EventBusTransaction = {
        executionPromise: savepointTx.promise,
        parentTransaction: { executionPromise: outerTx.promise },
      };
      const context = { internal: true };
      const payload = { id: 'tx-1', count: 42 };

      bus.register(TxEvent, {
        inTransaction: [
          async (trx, ctx, event) => {
            assert.equal(trx, transacting);
            assert.equal(ctx, context);
            assert.equal(event, payload);
            trace.push('inTx-1:start');
            await firstGate.promise;
            trace.push('inTx-1:end');
          },
          (trx, ctx, event) => {
            assert.equal(trx, transacting);
            assert.equal(ctx, context);
            assert.equal(event, payload);
            trace.push('inTx-2:sync');
          },
          async (_trx, _ctx, event) => {
            trace.push(`inTx-3:start:${event.id}`);
            thirdStarted.resolve();
            await secondGate.promise;
            trace.push('inTx-3:end');
          },
        ],
        afterCommit: [
          async (event) => {
            assert.equal(event, payload);
            trace.push(`afterCommit:start:${event.id}`);
            afterStarted.resolve();
            await afterGate.promise;
            trace.push('afterCommit:end');
          },
        ],
      });

      // Second registration appends after the first and receives undefined when context is omitted.
      bus.register(TxEvent, { inTransaction: [] });
      bus.register(TxEvent, {
        inTransaction: [
          (_trx, ctx) => {
            trace.push(`inTx-4:ctx=${String(ctx)}`);
          },
        ],
      });

      let emitResolved = false;
      const emitPromise = bus
        .emitInTransaction(TxEvent, payload, { transacting, context })
        .then(() => {
          emitResolved = true;
        });

      // Handler 2 must not start until handler 1 resolves.
      await setTimeout(0);
      assert.deepEqual(trace, ['inTx-1:start']);
      assert.equal(afterCommit.mock.calls.length, 0);
      assert.equal(emitResolved, false);

      // Concurrently calling allSettled() while inTransaction is in flight must wait for commit too.
      let settled = false;
      const settledPromise = bus
        .forTests()
        .allSettled()
        .then(() => {
          settled = true;
        });

      firstGate.resolve();
      await thirdStarted.promise;
      await setTimeout(0);
      assert.deepEqual(trace, ['inTx-1:start', 'inTx-1:end', 'inTx-2:sync', 'inTx-3:start:tx-1']);
      assert.equal(afterCommit.mock.calls.length, 0);

      secondGate.resolve();
      await emitPromise;
      assert.equal(emitResolved, true);
      assert.deepEqual(trace, [
        'inTx-1:start',
        'inTx-1:end',
        'inTx-2:sync',
        'inTx-3:start:tx-1',
        'inTx-3:end',
        'inTx-4:ctx=[object Object]',
      ]);
      assert.equal(afterCommit.mock.calls.length, 1);
      assert.equal(settled, false);

      // Savepoint release alone must not trigger afterCommit.
      savepointTx.resolve();
      await setTimeout(0);
      assert.equal(settled, false);
      assert.equal(trace.includes('afterCommit:start:tx-1'), false);

      outerTx.resolve();
      await afterStarted.promise;
      await setTimeout(0);
      assert.deepEqual(trace, [
        'inTx-1:start',
        'inTx-1:end',
        'inTx-2:sync',
        'inTx-3:start:tx-1',
        'inTx-3:end',
        'inTx-4:ctx=[object Object]',
        'afterCommit:start:tx-1',
      ]);
      assert.equal(settled, false);

      afterGate.resolve();
      await settledPromise;
      assert.equal(settled, true);
      assert.deepEqual(trace, [
        'inTx-1:start',
        'inTx-1:end',
        'inTx-2:sync',
        'inTx-3:start:tx-1',
        'inTx-3:end',
        'inTx-4:ctx=[object Object]',
        'afterCommit:start:tx-1',
        'afterCommit:end',
      ]);
      assert.equal(loggerError.mock.calls.length, 0);
      assert.equal(loggerWarn.mock.calls.length, 0);

      // Context omitted -> handlers receive undefined; rollback drops afterCommit.
      bus.clearSubscribers();
      let seenUndefinedCtx: unknown = 'sentinel';
      const afterRollbackSpy = vi.fn();
      bus.register(TxEvent, {
        inTransaction: [
          (_trx, ctx) => {
            seenUndefinedCtx = ctx;
          },
        ],
        afterCommit: [afterRollbackSpy],
      });

      const rollbackTx = createDeferred<void>();
      const rollbackErr = new Error('outer-tx-rollback');
      await bus.emitInTransaction(
        TxEvent,
        { id: 'tx-rollback', count: 2 },
        { transacting: { executionPromise: rollbackTx.promise } },
      );
      assert.equal(seenUndefinedCtx, undefined);

      rollbackTx.reject(rollbackErr);
      await bus.forTests().allSettled();
      assert.equal(afterRollbackSpy.mock.calls.length, 0);
      assert.equal(loggerError.mock.calls.length, 1);
      assert.equal(loggerError.mock.calls[0]?.[1], rollbackErr);
    });

    it('propagates sync throws and async rejections from inTransaction handlers, halts remaining handlers, skips afterCommit, and keeps settle tracking clean', async function () {
      const { bus, loggerError, afterCommit } = createBus();
      const trace: string[] = [];
      const syncErr = new Error('inTx sync boom');
      const asyncErr = new Error('inTx async boom');
      const transacting: EventBusTransaction = { executionPromise: Promise.resolve() };

      bus.register(TxEvent, {
        inTransaction: [
          () => {
            trace.push('h1');
            throw syncErr;
          },
          () => {
            trace.push('h2-unreached');
          },
        ],
        afterCommit: [
          () => {
            trace.push('afterCommit-unreached');
          },
        ],
      });

      await assert.rejects(
        () => bus.emitInTransaction(TxEvent, { id: 'sync-fail', count: 1 }, { transacting }),
        (err) => err === syncErr,
      );
      assert.deepEqual(trace, ['h1']);
      assert.equal(afterCommit.mock.calls.length, 0);
      assert.equal(loggerError.mock.calls.length, 0);
      await bus.forTests().allSettled();

      bus.clearSubscribers();
      trace.length = 0;

      bus.register(TxEvent, {
        inTransaction: [
          () => {
            trace.push('h1');
          },
          async () => {
            trace.push('h2-start');
            await Promise.resolve();
            throw asyncErr;
          },
          () => {
            trace.push('h3-unreached');
          },
        ],
        afterCommit: [
          () => {
            trace.push('afterCommit-unreached');
          },
        ],
      });

      await assert.rejects(
        () => bus.emitInTransaction(TxEvent, { id: 'async-fail', count: 2 }, { transacting }),
        (err) => err === asyncErr,
      );
      assert.deepEqual(trace, ['h1', 'h2-start']);
      assert.equal(afterCommit.mock.calls.length, 0);
      assert.equal(loggerError.mock.calls.length, 0);
      await bus.forTests().allSettled();
    });

    it('succeeds cleanly with zero inTransaction handlers and validates payload once in emitInTransaction', async function () {
      const { bus, loggerWarn, loggerError, afterCommit } = createBus();
      const transacting: EventBusTransaction = { executionPromise: Promise.resolve() };

      // No subscribers registered at all.
      await bus.emitInTransaction(TxEvent, { id: 'no-subs', count: 0 }, { transacting });
      await bus.forTests().allSettled();

      const receivedInTx: unknown[] = [];
      const receivedAfterCommit: unknown[] = [];

      bus.register(TxEvent, {
        inTransaction: [
          (_trx, _ctx, payload) => {
            receivedInTx.push(payload);
          },
        ],
        afterCommit: [
          (payload) => {
            receivedAfterCommit.push(payload);
          },
        ],
      });

      const invalidWithExtra = {
        id: 123,
        count: 'bad',
        extra: 'preserved',
      } as unknown as { id: string; count: number };

      await bus.emitInTransaction(TxEvent, invalidWithExtra, { transacting });
      await bus.forTests().allSettled();

      // Single validation warning across both phases, delivering the exact original reference.
      assert.equal(loggerWarn.mock.calls.length, 1);
      assert.equal(loggerError.mock.calls.length, 0);
      assert.equal(receivedInTx[0], invalidWithExtra);
      assert.equal(receivedAfterCommit[0], invalidWithExtra);

      // Strict mode rejects before running inTransaction or scheduling afterCommit.
      bus.forTests().setThrowOnValidationError(true);
      await assert.rejects(
        () => bus.emitInTransaction(TxEvent, invalidWithExtra, { transacting }),
        (err) => err instanceof z.ZodError,
      );
      assert.equal(receivedInTx.length, 1);
      assert.equal(afterCommit.mock.calls.length, 1);
      await bus.forTests().allSettled();
    });

    it('skips scheduling afterCommit and logs no rollback error when no afterCommit subscribers exist', async function () {
      const { bus, loggerError, afterCommit } = createBus();
      const inTxSeen: string[] = [];

      bus.register(TxEvent, {
        inTransaction: [
          (_trx, _ctx, payload) => {
            inTxSeen.push(payload.id);
          },
        ],
      });

      const emitRollback = createDeferred<void>();
      emitRollback.promise.catch(() => {});
      bus.emit(
        TestEvent,
        { id: 'emit-no-after-sub', count: 1 },
        { transacting: { executionPromise: emitRollback.promise } },
      );
      emitRollback.reject(new Error('emit-rollback'));
      await bus.forTests().allSettled();

      const inTxRollback = createDeferred<void>();
      inTxRollback.promise.catch(() => {});
      await bus.emitInTransaction(
        TxEvent,
        { id: 'tx-no-after-sub', count: 2 },
        { transacting: { executionPromise: inTxRollback.promise } },
      );
      inTxRollback.reject(new Error('in-tx-rollback'));
      await bus.forTests().allSettled();

      assert.deepEqual(inTxSeen, ['tx-no-after-sub']);
      assert.equal(afterCommit.mock.calls.length, 0);
      assert.equal(loggerError.mock.calls.length, 0);
    });

    it('works when testHelpers is disabled and clears inTransaction handlers on clearSubscribers()', async function () {
      const { bus } = createBus({ testHelpers: false });
      const seen: string[] = [];

      bus.register(TxEvent, {
        inTransaction: [
          (_trx, _ctx, payload) => {
            seen.push(`inTx:${payload.id}`);
          },
        ],
        afterCommit: [
          (payload) => {
            seen.push(`after:${payload.id}`);
          },
        ],
      });

      await bus.emitInTransaction(
        TxEvent,
        { id: '1', count: 1 },
        { transacting: { executionPromise: Promise.resolve() } },
      );
      await setTimeout(10);
      assert.deepEqual(seen, ['inTx:1', 'after:1']);

      bus.clearSubscribers();
      await bus.emitInTransaction(
        TxEvent,
        { id: '2', count: 2 },
        { transacting: { executionPromise: Promise.resolve() } },
      );
      await setTimeout(10);
      assert.deepEqual(seen, ['inTx:1', 'after:1']);
    });

    it('supports forTests().subscribe() for afterCommit handlers on transactional events', async function () {
      const { bus } = createBus();
      const seen: string[] = [];

      bus.forTests().subscribe(TxEvent, (payload) => {
        seen.push(payload.id);
      });

      await bus.emitInTransaction(
        TxEvent,
        { id: 'test-sub', count: 1 },
        { transacting: { executionPromise: Promise.resolve() } },
      );
      await bus.forTests().allSettled();
      assert.deepEqual(seen, ['test-sub']);
    });

    it('throws IncorrectUsageError at runtime for invalid transactional/non-transactional combinations', async function () {
      const { bus, afterCommit } = createBus();
      const transacting: EventBusTransaction = { executionPromise: Promise.resolve() };
      const untypedBus = bus as unknown as {
        emit(event: unknown, payload: unknown, options?: unknown): void;
        emitInTransaction(event: unknown, payload: unknown, options?: unknown): Promise<void>;
        register(event: unknown, phases: unknown): void;
      };

      assert.throws(
        () => untypedBus.emit(TxEvent, { id: '1', count: 1 }, { transacting }),
        (err) => err instanceof errors.IncorrectUsageError,
      );

      await assert.rejects(
        () => untypedBus.emitInTransaction(TestEvent, { id: '1', count: 1 }, { transacting }),
        (err) => err instanceof errors.IncorrectUsageError,
      );

      await assert.rejects(
        () => untypedBus.emitInTransaction(TxEvent, { id: '1', count: 1 }, {}),
        (err) => err instanceof errors.IncorrectUsageError,
      );

      await assert.rejects(
        () => untypedBus.emitInTransaction(TxEvent, { id: '1', count: 1 }),
        (err) => err instanceof errors.IncorrectUsageError,
      );

      assert.throws(
        () => untypedBus.register(TestEvent, { inTransaction: [() => {}] }),
        (err) => err instanceof errors.IncorrectUsageError,
      );

      assert.throws(
        () => untypedBus.register(TestEvent, { inTransaction: [] }),
        (err) => err instanceof errors.IncorrectUsageError,
      );

      assert.equal(afterCommit.mock.calls.length, 0);
    });
  });
});

class Tier {
  readonly id: string;

  constructor(id: string) {
    this.id = id;
  }
}

describe('EventBus types', function () {
  it('lets producers and subscribers use opaque fields without casts', function () {
    const PlainEvent = defineEvent({
      name: 'opaque.plain',
      schema: z.object({ id: z.string() }),
    });
    const TopLevelOpaqueEvent = defineEvent({
      name: 'opaque.top',
      schema: z.object({
        tier: opaque<Tier>(),
      }),
    });

    const bus = new EventBus({
      logger: { error: () => {}, warn: () => {} },
      afterCommit: (_tx, fn) => fn(),
    });

    const assertTypeRejections = () => {
      // @ts-expect-error Mismatched payload is rejected at emit time.
      bus.emit(PlainEvent, { id: 123 });

      bus.register(PlainEvent, {
        // @ts-expect-error inOrder is not a supported subscriber phase.
        inOrder: [],
      });
    };
    assert.equal(typeof assertTypeRejections, 'function');

    let seenTierId: string | undefined;
    bus.register(TopLevelOpaqueEvent, {
      afterCommit: [
        (payload) => {
          // Subscribers read T directly without a cast.
          const plainTier: Tier = payload.tier;
          seenTierId = plainTier.id;
        },
      ],
    });

    // Producers pass plain T without a cast.
    bus.emit(TopLevelOpaqueEvent, { tier: new Tier('tier_plain') });
    assert.equal(seenTierId, 'tier_plain');
  });

  it('enforces transactional event contracts at compile time across emit, emitInTransaction, and register', function () {
    interface CustomTrx extends EventBusTransaction {
      readonly txTag: 'knex';
    }
    interface CustomCtx {
      readonly userId: string;
    }

    const PlainEvent = defineEvent({
      name: 'contract.plain',
      schema: z.object({ id: z.string() }),
    });
    const TxEvent = defineEvent({
      name: 'contract.tx',
      transactional: true,
      schema: z.object({ id: z.string() }),
    });
    const SerializableTxEvent: SerializableEvent<typeof TxEvent> = TxEvent;
    assert.equal(SerializableTxEvent.name, 'contract.tx');

    const txHandler: EventHandler<typeof TxEvent> = (payload) => {
      expectTypeOf(payload).toEqualTypeOf<{ id: string }>();
    };
    assert.equal(typeof txHandler, 'function');

    const bus = new EventBus<CustomTrx, CustomCtx>({
      logger: { error: () => {}, warn: () => {} },
      afterCommit: (_tx, fn) => fn(),
    });

    const validTrx: CustomTrx = {
      executionPromise: Promise.resolve(),
      txTag: 'knex',
    };
    const validCtx: CustomCtx = { userId: 'user-1' };

    bus.register(TxEvent, {
      inTransaction: [
        (trx, context, payload) => {
          expectTypeOf(trx).toEqualTypeOf<CustomTrx>();
          expectTypeOf(context).toEqualTypeOf<CustomCtx | undefined>();
          expectTypeOf(payload).toEqualTypeOf<{ id: string }>();
        },
      ],
      afterCommit: [
        (payload) => {
          expectTypeOf(payload).toEqualTypeOf<{ id: string }>();
        },
      ],
    });

    const typedHandler: InTransactionEventHandler<typeof TxEvent, CustomTrx, CustomCtx> = (
      _trx,
      _context,
      _payload,
    ) => {};
    assert.equal(typeof typedHandler, 'function');

    const assertContracts = async () => {
      // Valid calls: with and without optional context.
      await bus.emitInTransaction(TxEvent, { id: '1' }, { transacting: validTrx });
      await bus.emitInTransaction(
        TxEvent,
        { id: '2' },
        { transacting: validTrx, context: validCtx },
      );

      // @ts-expect-error Transactional events cannot use sync emit().
      bus.emit(TxEvent, { id: 'bad-sync' });

      // @ts-expect-error Non-transactional events cannot use emitInTransaction().
      await bus.emitInTransaction(PlainEvent, { id: 'bad-tx' }, { transacting: validTrx });

      // @ts-expect-error emitInTransaction() requires transacting.
      await bus.emitInTransaction(TxEvent, { id: 'missing-trx' }, {});

      await bus.emitInTransaction(
        TxEvent,
        { id: 'wrong-trx' },
        // @ts-expect-error transacting must match CustomTrx.
        { transacting: { executionPromise: Promise.resolve() } },
      );

      await bus.emitInTransaction(
        TxEvent,
        { id: 'wrong-ctx' },
        // @ts-expect-error context must match CustomCtx.
        { transacting: validTrx, context: { userId: 123 } },
      );

      bus.register(PlainEvent, {
        // @ts-expect-error Non-transactional events cannot register inTransaction handlers.
        inTransaction: [() => {}],
      });

      const badPhases = { inTransaction: [() => {}] };
      // @ts-expect-error Non-fresh objects with inTransaction are also rejected on non-transactional events.
      bus.register(PlainEvent, badPhases);
    };

    assert.equal(typeof assertContracts, 'function');
  });
});
