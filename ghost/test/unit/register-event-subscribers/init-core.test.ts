import assert from 'node:assert/strict';
import type { Knex } from 'knex';
import sinon from 'sinon';
import { registerInInitCore } from '../../../core/register-event-subscribers';
import {
  SegmentAddedEvent,
  SegmentDeletedEvent,
  SegmentEditedEvent,
  type SegmentAddedEventPayload,
  type SegmentDeletedEventPayload,
  type SegmentEditedEventPayload,
} from '../../../core/server/services/segments/events';
import type { RequestContext } from '../../../core/shared/request-context';
import { createInitCoreDeps } from '../../utils/register-event-subscribers';

describe('register-event-subscribers (initCore)', function () {
  afterEach(function () {
    sinon.restore();
  });

  it('forwards segment change events to recordSegmentChanges in transaction and defaults absent context', async function () {
    const { deps, eventBus, logger } = createInitCoreDeps();
    const recordSegmentChanges = deps.recordSegmentChanges as sinon.SinonStub;

    registerInInitCore(deps);

    const baseSegment = {
      id: 'segment-1',
      name: 'Paid Members',
      slug: 'paid-members',
      filter: 'status:paid',
      created_at: new Date('2026-01-01T00:00:00Z'),
      updated_at: new Date('2026-01-01T00:00:00Z'),
    };
    const editedSegment = {
      ...baseSegment,
      name: 'VIP Members',
      updated_at: new Date('2026-01-02T00:00:00Z'),
    };
    const trx = { executionPromise: Promise.resolve() } as unknown as Knex.Transaction;
    const context: RequestContext = { actor: { id: 'user-1', type: 'user' } };

    const addedPayload: SegmentAddedEventPayload = {
      type: 'SegmentAdded',
      verb: 'added',
      next: baseSegment,
    };
    await eventBus.emitInTransaction(SegmentAddedEvent, addedPayload, {
      transacting: trx,
      context,
    });
    sinon.assert.calledOnceWithExactly(
      recordSegmentChanges,
      sinon.match.same(trx),
      sinon.match.same(context),
      sinon.match.same(addedPayload),
    );

    const editedPayload: SegmentEditedEventPayload = {
      type: 'SegmentEdited',
      verb: 'edited',
      previous: baseSegment,
      next: editedSegment,
    };
    await eventBus.emitInTransaction(SegmentEditedEvent, editedPayload, { transacting: trx });
    sinon.assert.calledTwice(recordSegmentChanges);
    assert.deepEqual(recordSegmentChanges.secondCall.args, [trx, { actor: null }, editedPayload]);

    const deletedPayload: SegmentDeletedEventPayload = {
      type: 'SegmentDeleted',
      verb: 'deleted',
      previous: editedSegment,
    };
    await eventBus.emitInTransaction(SegmentDeletedEvent, deletedPayload, {
      transacting: trx,
      context,
    });
    sinon.assert.calledThrice(recordSegmentChanges);
    sinon.assert.calledWithExactly(
      recordSegmentChanges.thirdCall,
      sinon.match.same(trx),
      sinon.match.same(context),
      sinon.match.same(deletedPayload),
    );
    sinon.assert.notCalled(logger.warn);
  });

  it('propagates recordSegmentChanges rejections and skips afterCommit on segment events', async function () {
    const failure = new Error('action log insert failed');
    const recordSegmentChanges = sinon.stub().rejects(failure);
    const { deps, eventBus, logger } = createInitCoreDeps({ recordSegmentChanges });

    registerInInitCore(deps);

    const afterCommitSpy = sinon.stub();
    eventBus.register(SegmentAddedEvent, { afterCommit: [afterCommitSpy] });

    const trx = { executionPromise: Promise.resolve() } as unknown as Knex.Transaction;
    const payload: SegmentAddedEventPayload = {
      type: 'SegmentAdded',
      verb: 'added',
      next: {
        id: 'segment-2',
        name: 'Free Members',
        slug: 'free-members',
        filter: 'status:free',
        created_at: new Date('2026-01-01T00:00:00Z'),
        updated_at: new Date('2026-01-01T00:00:00Z'),
      },
    };

    await assert.rejects(
      () => eventBus.emitInTransaction(SegmentAddedEvent, payload, { transacting: trx }),
      (err) => err === failure,
    );
    await eventBus.forTests().allSettled();
    sinon.assert.notCalled(afterCommitSpy);
    sinon.assert.notCalled(logger.warn);
  });
});
