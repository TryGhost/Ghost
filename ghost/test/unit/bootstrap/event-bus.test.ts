import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setTimeout } from 'node:timers/promises';
import path from 'node:path';
import errors from '@tryghost/errors';
import type { Knex } from 'knex';
import sinon from 'sinon';
import { z } from 'zod';
import type { EventBusLogger, EventBusTestHelpers, EventBusTransaction } from '#foundation/events';
import type { RequestContext } from '../../../core/shared/request-context';
import { afterCommit as realAfterCommit } from '../../../core/server/lib/after-commit';
import type * as TestEventBusUtilsModule from '../../utils/event-bus';

const ghostRoot = path.resolve(__dirname, '../../..');
const ghostRequire = createRequire(path.join(ghostRoot, 'index.js'));
const localRequire = createRequire(__filename);

// Required, as Core requires them, so these are the copies boot uses.
const { defineEvent } = localRequire('#support/events') as typeof import('#support/events');
const { EventBus } = localRequire('#foundation/events') as typeof import('#foundation/events');
const { provideEventBus } = localRequire(
  '../../../bootstrap/event-bus',
) as typeof import('../../../bootstrap/event-bus');
const utils = localRequire('../../utils/event-bus') as typeof TestEventBusUtilsModule;

const busKey = Symbol.for('ghost/bootstrap/event-bus:bus');
type BusSlot = { [busKey]?: ReturnType<typeof provideEventBus> };

/** A bus composed as bootstrap composes Ghost's, with the logger and afterCommit given. */
function createBus(options: { logger: EventBusLogger; afterCommit: typeof realAfterCommit }) {
  return new EventBus<Knex.Transaction, RequestContext>({ ...options, testHelpers: true });
}

describe('bootstrap event bus', function () {
  let originalNodeEnv: string | undefined;

  beforeEach(function () {
    originalNodeEnv = process.env.NODE_ENV;
  });

  afterEach(function () {
    sinon.restore();
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  /** Builds a bus in an empty slot under `nodeEnv`, then puts the thread's bus back. */
  function provideFreshBus(nodeEnv: string | undefined) {
    const slot = globalThis as BusSlot;
    const previous = slot[busKey];
    delete slot[busKey];
    if (nodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = nodeEnv;
    }
    try {
      return provideEventBus();
    } finally {
      slot[busKey] = previous;
    }
  }

  it('loads #support/events and #foundation/events through Node CommonJS require() from ghost', function () {
    const supportEvents = ghostRequire('#support/events') as typeof import('#support/events');
    const foundationEvents = ghostRequire(
      '#foundation/events',
    ) as typeof import('#foundation/events');

    assert.equal(typeof supportEvents.defineEvent, 'function');
    assert.equal(typeof supportEvents.opaque, 'function');
    assert.equal(typeof foundationEvents.EventBus, 'function');

    const PingEvent = supportEvents.defineEvent({
      name: 'cjs.ping',
      schema: z.object({ message: z.string() }),
    });

    const bus = new foundationEvents.EventBus({
      logger: { error: () => {}, warn: () => {} },
      afterCommit: (_tx, fn) => fn(),
    });

    const seen: string[] = [];
    bus.register(PingEvent, {
      afterCommit: [
        (payload) => {
          seen.push(payload.message);
        },
      ],
    });

    bus.emit(PingEvent, { message: 'loaded-via-cjs' });
    assert.deepEqual(seen, ['loaded-via-cjs']);
  });

  it('returns the same bus on every call, kept in its globalThis slot', function () {
    const bus = provideEventBus();
    assert.ok(bus instanceof EventBus);
    assert.equal(provideEventBus(), bus);
    assert.equal((globalThis as BusSlot)[busKey], bus);
  });

  it("logs through Ghost's logger and delivers after the outermost commit", async function () {
    const logging = localRequire('@tryghost/logging');
    const warn = sinon.stub(logging, 'warn');
    const bus = provideFreshBus('testing');

    const ComposedEvent = defineEvent({
      name: 'bootstrap.composed',
      schema: z.object({ id: z.string() }),
    });
    const delivered: unknown[] = [];
    bus.register(ComposedEvent, { afterCommit: [(payload) => void delivered.push(payload.id)] });

    bus.emit(ComposedEvent, { id: 123 } as unknown as { id: string });
    sinon.assert.calledOnce(warn);

    const outerCommit = Promise.withResolvers<void>();
    const nestedTx = {
      executionPromise: Promise.resolve(),
      parentTransaction: { executionPromise: outerCommit.promise },
    } as unknown as Knex.Transaction;
    bus.emit(ComposedEvent, { id: 'committed' }, { transacting: nestedTx });
    await setTimeout(0);
    assert.deepEqual(delivered, [123]);

    outerCommit.resolve();
    await bus.forTests().allSettled();
    assert.deepEqual(delivered, [123, 'committed']);
  });

  it('delivers on commit and drops on rollback when wired with server/lib/after-commit', async function () {
    const loggerError = sinon.stub();
    const bus = createBus({
      logger: { error: loggerError, warn: sinon.stub() },
      afterCommit: realAfterCommit,
    });

    const RealAfterCommitEvent = defineEvent({
      name: 'shared.real-after-commit',
      schema: z.object({ id: z.string() }),
    });

    const delivered: string[] = [];
    bus.register(RealAfterCommitEvent, {
      afterCommit: [
        (payload) => {
          delivered.push(payload.id);
        },
      ],
    });

    // Without transaction: synchronous delivery.
    bus.emit(RealAfterCommitEvent, { id: 'sync' });
    assert.deepEqual(delivered, ['sync']);

    // Committed nested transaction (savepoint inside outer transaction): delivers only after outer commit.
    const outerCommit = Promise.withResolvers<void>();
    const innerCommit = Promise.withResolvers<void>();
    const nestedTx: EventBusTransaction = {
      executionPromise: innerCommit.promise,
      parentTransaction: { executionPromise: outerCommit.promise },
    };

    bus.emit(RealAfterCommitEvent, { id: 'committed' }, { transacting: nestedTx });
    // A whole event-loop turn drains every microtask, so delivery that waited only for the
    // savepoint would have happened by now.
    innerCommit.resolve();
    await setTimeout(0);
    assert.deepEqual(delivered, ['sync']);

    outerCommit.resolve();
    await bus.forTests().allSettled();
    assert.deepEqual(delivered, ['sync', 'committed']);
    assert.equal(loggerError.callCount, 0);

    // Rolled back transaction: does not deliver and logs error.
    const rollback = Promise.withResolvers<void>();
    const rollbackErr = new Error('tx-rollback');
    bus.emit(
      RealAfterCommitEvent,
      { id: 'rolled-back' },
      { transacting: { executionPromise: rollback.promise } },
    );
    rollback.reject(rollbackErr);
    await bus.forTests().allSettled();

    assert.deepEqual(delivered, ['sync', 'committed']);
    assert.equal(loggerError.callCount, 1);
    assert.equal(loggerError.firstCall.args[1], rollbackErr);
  });

  it('enables forTests() only when NODE_ENV starts with test', function () {
    assert.equal(typeof provideFreshBus('testing').forTests().allSettled, 'function');
    for (const nodeEnv of ['production', undefined]) {
      assert.throws(
        () => provideFreshBus(nodeEnv).forTests(),
        (err) => err instanceof errors.IncorrectUsageError,
      );
    }
  });

  it('logs two-argument warnings and errors cleanly through GhostLogger with stack info', function () {
    const { GhostLogger } = localRequire('@tryghost/logging/factory');
    const logger = new GhostLogger({ transports: [] });
    const captured: Array<{ level: string; obj: Record<string, unknown>; args: unknown[] }> = [];
    const record =
      (level: string) =>
      (obj: Record<string, unknown>, ...args: unknown[]) => {
        captured.push({ level, obj, args });
      };

    logger.streams.capture = {
      name: 'capture',
      log: {
        trace: record('trace'),
        debug: record('debug'),
        info: record('info'),
        warn: record('warn'),
        error: record('error'),
      },
    };

    const bus = createBus({
      logger,
      afterCommit: (_tx, fn) => fn(),
    });

    const LogTestEvent = defineEvent({
      name: 'shared.log-test',
      schema: z.object({ id: z.string() }),
    });
    const handlerBoom = new Error('handler-boom');
    bus.register(LogTestEvent, {
      afterCommit: [
        () => {
          throw handlerBoom;
        },
      ],
    });

    // Invalid payload triggers warn; throwing handler triggers error.
    bus.emit(LogTestEvent, { id: 123 } as unknown as { id: string });

    assert.equal(captured.length, 2);
    assert.equal(captured[0]?.level, 'warn');
    assert.ok(captured[0]?.obj.err instanceof Error);
    assert.ok(typeof captured[0]?.obj.err.stack === 'string');

    assert.equal(captured[1]?.level, 'error');
    assert.equal(captured[1]?.obj.err, handlerBoom);
    assert.ok(typeof captured[1]?.obj.err.stack === 'string');
  });

  it('test utilities reach the bus boot built and wait for its handlers', async function () {
    const bus = provideEventBus();
    const helpers: EventBusTestHelpers = utils.getEventBusForTests();
    assert.equal(helpers, bus.forTests());

    assert.equal(utils.getEventBus(), bus);

    const BridgeEvent = defineEvent({
      name: 'shared.bridge',
      schema: z.object({ ok: z.boolean() }),
    });

    let resolveHandler!: () => void;
    const handlerDone = new Promise<void>((resolve) => {
      resolveHandler = resolve;
    });

    let completed = false;
    helpers.subscribe(BridgeEvent, async () => {
      await handlerDone;
      completed = true;
    });

    bus.emit(BridgeEvent, { ok: true });
    let settled = false;
    const wait = utils.allEventsSettled().then(() => {
      settled = true;
    });

    await setTimeout(0);
    assert.equal(settled, false);
    resolveHandler();
    await wait;
    assert.equal(settled, true);
    assert.equal(completed, true);
  });

  it('delivers emitInTransaction sequentially with real afterCommit, rolls back cleanly, and skips afterCommit on handler error', async function () {
    const loggerError = sinon.stub();
    const bus = createBus({
      logger: { error: loggerError, warn: sinon.stub() },
      afterCommit: realAfterCommit,
    });

    const RealInTxEvent = defineEvent({
      name: 'shared.real-in-transaction',
      transactional: true,
      schema: z.object({ id: z.string() }),
    });

    const trace: string[] = [];
    const firstStarted = Promise.withResolvers<void>();
    const firstDone = Promise.withResolvers<void>();
    const context = { actor: { id: 'actor-1', type: 'user' as const } };

    const outerCommit = Promise.withResolvers<void>();
    const innerCommit = Promise.withResolvers<void>();
    const nestedTx = {
      executionPromise: innerCommit.promise,
      parentTransaction: { executionPromise: outerCommit.promise },
    } as unknown as Knex.Transaction;

    bus.register(RealInTxEvent, {
      inTransaction: [
        async (trx, ctx, payload) => {
          assert.equal(trx, nestedTx);
          assert.equal(ctx, context);
          trace.push(`inTx-1:start:${payload.id}`);
          firstStarted.resolve();
          await firstDone.promise;
          trace.push(`inTx-1:end:${payload.id}`);
        },
        (trx, ctx, payload) => {
          assert.equal(trx, nestedTx);
          assert.equal(ctx, context);
          trace.push(`inTx-2:${payload.id}`);
        },
      ],
      afterCommit: [
        (payload) => {
          trace.push(`afterCommit:${payload.id}`);
        },
      ],
    });

    const emitDone = bus.emitInTransaction(
      RealInTxEvent,
      { id: 'committed' },
      { transacting: nestedTx, context },
    );
    await firstStarted.promise;
    await setTimeout(0);
    assert.deepEqual(trace, ['inTx-1:start:committed']);

    firstDone.resolve();
    await emitDone;
    assert.deepEqual(trace, ['inTx-1:start:committed', 'inTx-1:end:committed', 'inTx-2:committed']);

    innerCommit.resolve();
    await setTimeout(0);
    assert.deepEqual(trace, ['inTx-1:start:committed', 'inTx-1:end:committed', 'inTx-2:committed']);

    outerCommit.resolve();
    await bus.forTests().allSettled();
    assert.deepEqual(trace, [
      'inTx-1:start:committed',
      'inTx-1:end:committed',
      'inTx-2:committed',
      'afterCommit:committed',
    ]);
    assert.equal(loggerError.callCount, 0);

    // Rolled back outer transaction skips afterCommit and logs error.
    bus.clearSubscribers();
    trace.length = 0;
    const afterCommitSpy = sinon.stub();
    bus.register(RealInTxEvent, {
      inTransaction: [
        (_trx, _ctx, payload) => {
          trace.push(`inTx:${payload.id}`);
        },
      ],
      afterCommit: [afterCommitSpy],
    });

    const rollback = Promise.withResolvers<void>();
    const rollbackErr = new Error('in-tx-rollback');
    await bus.emitInTransaction(
      RealInTxEvent,
      { id: 'rolled-back' },
      { transacting: { executionPromise: rollback.promise } as unknown as Knex.Transaction },
    );
    rollback.reject(rollbackErr);
    await bus.forTests().allSettled();

    assert.deepEqual(trace, ['inTx:rolled-back']);
    assert.equal(afterCommitSpy.callCount, 0);
    assert.equal(loggerError.callCount, 1);
    assert.equal(loggerError.firstCall.args[1], rollbackErr);

    // Handler failure rejects emitInTransaction and never schedules afterCommit.
    bus.clearSubscribers();
    trace.length = 0;
    const handlerErr = new Error('in-tx-handler-failed');
    const handlerAfterSpy = sinon.stub();
    bus.register(RealInTxEvent, {
      inTransaction: [
        () => {
          trace.push('before-throw');
          throw handlerErr;
        },
        () => {
          trace.push('after-throw-unreached');
        },
      ],
      afterCommit: [handlerAfterSpy],
    });

    const okTx = { executionPromise: Promise.resolve() } as unknown as Knex.Transaction;
    await assert.rejects(
      () => bus.emitInTransaction(RealInTxEvent, { id: 'failed' }, { transacting: okTx }),
      (err) => err === handlerErr,
    );
    await bus.forTests().allSettled();
    assert.deepEqual(trace, ['before-throw']);
    assert.equal(handlerAfterSpy.callCount, 0);
    assert.equal(loggerError.callCount, 1);
  });
});
