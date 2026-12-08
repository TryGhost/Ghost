import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';
import errors from '@tryghost/errors';
import { describe, it, vi } from 'vitest';
import { z } from 'zod';
import { defineEvent, opaque } from '@tryghost/support/events';
import { EventBus, type AfterCommitFn, type EventBusTransaction } from '../../src/events/index.ts';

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

    bus.register(TestEvent, (payload) => {
      trace.push(`handler:${payload.id}`);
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

    bus.register(TestEvent, async (payload) => {
      delivered.push(`start:${payload.id}`);
      handlerStarted.resolve();
      await handlerDone.promise;
      delivered.push(`end:${payload.id}`);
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

    // A rolled back outer transaction drops delivery and logs nothing: the emitter sees the rollback.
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
    assert.equal(loggerError.mock.calls.length, 0);
    assert.equal(loggerWarn.mock.calls.length, 0);
  });

  it('starts subscribers in registration order without awaiting them or each other', async function () {
    const { bus } = createBus();
    const events: string[] = [];
    const d1 = createDeferred<void>();
    const d2 = createDeferred<void>();

    bus.register(TestEvent, async () => {
      events.push('start-1');
      await d1.promise;
      events.push('end-1');
    });
    bus.register(TestEvent, async () => {
      events.push('start-2');
      await d2.promise;
      events.push('end-2');
    });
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
    const { bus, loggerError, loggerWarn, afterCommit } = createBus();

    bus.emit(TestEvent, { id: 'nobody', count: 0 });
    // Nothing is scheduled, so a rollback logs no skipped event.
    const rolledBack = Promise.reject(new Error('rolled back'));
    rolledBack.catch(() => {});
    bus.emit(
      TestEvent,
      { id: 'nobody', count: 1 },
      { transacting: { executionPromise: rolledBack } },
    );
    await bus.forTests().allSettled();
    await setTimeout(0);
    assert.equal(afterCommit.mock.calls.length, 0);
    assert.equal(loggerError.mock.calls.length, 0);
    assert.equal(loggerWarn.mock.calls.length, 0);
  });

  it('isolates synchronous throws and async rejections and logs both at error level', async function () {
    const { bus, loggerError, loggerWarn } = createBus();
    const trace: string[] = [];
    const syncErr = new Error('sync boom');
    const asyncErr = new Error('async boom');

    bus.register(TestEvent, () => {
      trace.push('h1');
      throw syncErr;
    });
    bus.register(TestEvent, async () => {
      trace.push('h2');
      await Promise.resolve();
      throw asyncErr;
    });
    bus.register(TestEvent, () => {
      trace.push('h3');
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

    bus.register(TestEvent, (payload) => {
      received.push(payload);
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
    bus.register(AsyncRefinedEvent, (payload) => {
      asyncDelivered.push(payload);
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
    bus.register(GetterEvent, (payload) => {
      getterDelivered.push(payload);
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

    bus.register(TestEvent, () => {
      count += 1;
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
    bus.register(TestEvent, (payload) => void seen.push(payload.id));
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

    bus.register(TestEvent, () => {
      throw new Error('untracked sync error');
    });
    bus.register(TestEvent, async () => {
      await Promise.resolve();
      throw new Error('untracked async error');
    });
    bus.register(TestEvent, async () => {
      await Promise.resolve();
      completedUntrackedAsync = true;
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
    // The two handler errors from the commit; the rollback logs nothing.
    assert.equal(loggerError.mock.calls.length, 2);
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

    bus.register(CopyA, (payload) => void seen.push(payload.value));

    bus.emit(CopyB, { value: 'across-copies' });
    assert.deepEqual(seen, ['across-copies']);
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

      // @ts-expect-error A handler for another payload is rejected at register time.
      bus.register(PlainEvent, (payload: { id: number }) => void payload);
    };
    assert.equal(typeof assertTypeRejections, 'function');

    let seenTierId: string | undefined;
    bus.register(TopLevelOpaqueEvent, (payload) => {
      // Subscribers read T directly without a cast.
      const plainTier: Tier = payload.tier;
      seenTierId = plainTier.id;
    });

    // Producers pass plain T without a cast.
    bus.emit(TopLevelOpaqueEvent, { tier: new Tier('tier_plain') });
    assert.equal(seenTierId, 'tier_plain');
  });
});
