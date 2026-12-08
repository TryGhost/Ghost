import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setTimeout } from 'node:timers/promises';
import path from 'node:path';
import errors from '@tryghost/errors';
import type { Knex } from 'knex';
import sinon from 'sinon';
import { z } from 'zod';
import type { EventBusLogger, EventBusTestHelpers, EventBusTransaction } from '#foundation/events';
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
  return new EventBus({ ...options, testHelpers: true });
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
    bus.register(PingEvent, (payload) => {
      seen.push(payload.message);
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
    bus.register(ComposedEvent, (payload) => void delivered.push(payload.id));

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
    bus.register(RealAfterCommitEvent, (payload) => {
      delivered.push(payload.id);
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
    bus.register(LogTestEvent, () => {
      throw handlerBoom;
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
});
