import assert from 'node:assert/strict';
import sinon from 'sinon';
import type { Knex } from 'knex';
import type SegmentsRoot from '../../../../../core/server/services/segments';
import {
  SegmentAddedEvent,
  SegmentDeletedEvent,
  SegmentEditedEvent,
} from '../../../../../core/server/services/segments/events';
import type { RequestContext } from '../../../../../core/shared/request-context';
import type * as EventBusModule from '../../../../../core/shared/event-bus';

const { IncorrectUsageError } = require('@tryghost/errors');
const db = require('../../../../../core/server/data/db');

const ROOT_PATH = require.resolve('../../../../../core/server/services/segments');
const EVENT_BUS_PATH = require.resolve('../../../../../core/shared/event-bus');

function makeTransactionFake(initialRow?: Record<string, unknown>) {
  let stored = initialRow;
  const query = {
    where: sinon.stub().callsFake(() => query),
    max: sinon.stub().callsFake(() => query),
    first: sinon.stub().callsFake(async () => stored ?? { highest: null }),
    forUpdate: sinon.stub().callsFake(() => query),
    insert: sinon.stub().callsFake(async () => []),
    update: sinon.stub().callsFake(async () => 1),
    del: sinon.stub().callsFake(async () => 1),
  };
  const trx = Object.assign(
    sinon.stub().callsFake(() => query),
    {
      executionPromise: Promise.resolve(),
    },
  ) as unknown as Knex.Transaction;

  return {
    trx,
    query,
    setRow(row: Record<string, unknown> | undefined) {
      stored = row;
    },
  };
}

describe('Segments service root', function () {
  const sandbox = sinon.createSandbox();
  let previousRoot: NodeJS.Module | undefined;
  let previousEventBusModule: NodeJS.Module | undefined;
  let eventBus: EventBusModule.GhostEventBus;
  let logger: { error: sinon.SinonStub; warn: sinon.SinonStub };
  let root: typeof SegmentsRoot;
  const ctx: RequestContext = { actor: { id: 'user-1', type: 'user' } };

  beforeEach(function () {
    previousRoot = require.cache[ROOT_PATH];
    previousEventBusModule = require.cache[EVENT_BUS_PATH];
    delete require.cache[ROOT_PATH];
    delete require.cache[EVENT_BUS_PATH];

    // Load models before stubbing db.knex so Bookshelf initialization uses real setup.
    require('../../../../../core/server/models');
    sandbox.stub(db, 'knex').get(() => sandbox.stub());

    logger = { error: sandbox.stub(), warn: sandbox.stub() };
    eventBus = (require(EVENT_BUS_PATH) as typeof EventBusModule).init({
      logger,
      afterCommit: (_tx, fn) => fn(),
    });
    root = require(ROOT_PATH).default;
  });

  afterEach(function () {
    sandbox.restore();
    delete require.cache[ROOT_PATH];
    if (previousRoot) {
      require.cache[ROOT_PATH] = previousRoot;
    }
    delete require.cache[EVENT_BUS_PATH];
    if (previousEventBusModule) {
      require.cache[EVENT_BUS_PATH] = previousEventBusModule;
    }
  });

  it('rejects init when shared/event-bus has not been initialized yet', async function () {
    delete require.cache[ROOT_PATH];
    delete require.cache[EVENT_BUS_PATH];
    const uninitializedRoot = require(ROOT_PATH).default as typeof SegmentsRoot;

    await assert.rejects(
      uninitializedRoot.init(),
      (err: unknown) =>
        err instanceof IncorrectUsageError &&
        err instanceof Error &&
        /Event bus used before init\(\)/.test(err.message),
    );
  });

  it('emits SegmentAddedEvent, SegmentEditedEvent, and SegmentDeletedEvent via emitInTransaction', async function () {
    const received: Array<{ event: string; trx: unknown; context: unknown; payload: unknown }> = [];
    const registerAll = (
      handler: (
        trx: Knex.Transaction,
        ctx: RequestContext | undefined,
        payload: unknown,
      ) => Promise<void> | void,
    ) => {
      for (const def of [SegmentAddedEvent, SegmentEditedEvent, SegmentDeletedEvent]) {
        eventBus.register(def, {
          inTransaction: [
            (trx, context, payload) => {
              received.push({ event: def.name, trx, context, payload });
              return handler(trx, context, payload);
            },
          ],
        });
      }
    };
    registerAll(async () => {});

    await root.init();
    const service = root.service;
    const fake = makeTransactionFake();

    const added = await service.add(
      ctx,
      {
        name: 'VIP Members',
        filter: 'status:paid',
        slug: 'vip-members',
      },
      fake.trx,
    );

    assert.equal(received.length, 1);
    assert.equal(received[0]?.event, 'segment.added');
    assert.equal(received[0]?.trx, fake.trx);
    assert.equal(received[0]?.context, ctx);
    assert.deepEqual(received[0]?.payload, {
      type: 'SegmentAdded',
      verb: 'added',
      next: added,
    });

    fake.setRow({
      id: added.id,
      name: added.name,
      slug: added.slug,
      filter: added.filter,
      created_at: added.created_at,
      updated_at: added.updated_at,
    });

    const edited = await service.edit(ctx, added.id, { name: 'All Paid' }, fake.trx);

    assert.equal(received.length, 2);
    assert.equal(received[1]?.event, 'segment.edited');
    assert.equal(received[1]?.trx, fake.trx);
    assert.equal(received[1]?.context, ctx);
    assert.deepEqual(received[1]?.payload, {
      type: 'SegmentEdited',
      verb: 'edited',
      previous: added,
      next: edited,
    });

    fake.setRow({
      id: edited.id,
      name: edited.name,
      slug: edited.slug,
      filter: edited.filter,
      created_at: edited.created_at,
      updated_at: edited.updated_at,
    });

    const deleted = await service.destroy(ctx, edited.id, fake.trx);

    assert.equal(received.length, 3);
    assert.equal(received[2]?.event, 'segment.deleted');
    assert.equal(received[2]?.trx, fake.trx);
    assert.equal(received[2]?.context, ctx);
    assert.deepEqual(received[2]?.payload, {
      type: 'SegmentDeleted',
      verb: 'deleted',
      previous: deleted,
    });
    sinon.assert.notCalled(logger.warn);
  });

  it('propagates inTransaction subscriber errors out of the command', async function () {
    const boom = new Error('history write failed');
    eventBus.register(SegmentAddedEvent, {
      inTransaction: [
        () => {
          throw boom;
        },
      ],
    });

    await root.init();
    const fake = makeTransactionFake();

    await assert.rejects(
      root.service.add(
        ctx,
        {
          name: 'Failing Segment',
          filter: 'status:free',
          slug: 'failing-segment',
        },
        fake.trx,
      ),
      (err) => err === boom,
    );
    sinon.assert.notCalled(logger.warn);
  });
});
