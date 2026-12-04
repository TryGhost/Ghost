import { afterEach, beforeAll, beforeEach, describe, it } from 'vitest';
import assert from 'node:assert/strict';
import ObjectId from 'bson-objectid';
import type { Knex } from 'knex';
import type { Automation } from '../../../core/server/services/automations/automations-repository';
import type { RequestContext } from '../../../core/server/lib/actor';

// Required rather than imported, so the test shares the module instances Ghost boots with.
const { agentProvider, fixtureManager, mockManager } = require('../../utils/e2e-framework');
const {
  setupAutomationsFixture,
  cleanupAutomationsFixture,
} = require('../../utils/automations-fixtures');
const models = require('../../../core/server/models');
const segments: typeof import('../../../core/server/services/segments') = require('../../../core/server/services/segments');

const newId = () => ObjectId().toHexString();

describe('Deleting automation trigger segments', function () {
  let agent: Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;
  const db: Knex = models.Base.knex;
  let context: RequestContext;
  let segmentId: string;
  let replacementId: string;
  let automationIds: string[];

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users');
    await agent.loginAsOwner();
    context = { actor: { id: fixtureManager.get('users', 0).id, type: 'user' } };
  });

  beforeEach(async function () {
    await setupAutomationsFixture();
    mockManager.mockLabsEnabled('automations');
    mockManager.mockLabsEnabled('automationsSegments');
    segmentId = newId();
    replacementId = newId();
    automationIds = await db('automations').orderBy('id').pluck('id');
    await db('segments').insert(
      [segmentId, replacementId].map((id, index) => ({
        id,
        name: `Segment ${id}`,
        slug: `segment-${id}`,
        filter: 'status:free',
        sort_order: index,
        created_at: new Date(),
        updated_at: new Date(),
      })),
    );
  });

  afterEach(async function () {
    mockManager.restore();
    await cleanupAutomationsFixture();
    await db('segments').whereIn('id', [segmentId, replacementId]).del();
  });

  async function read(id: string): Promise<Automation> {
    const { body } = await agent.get(`automations/${id}`).expectStatus(200);
    return body.automations[0];
  }

  async function configure({
    id,
    status,
    segmentId: triggerSegmentId,
  }: {
    id: string;
    status: 'active' | 'inactive' | 'archived';
    segmentId: string;
  }) {
    await db('automations').where('id', id).update({ status });
    await db('automation_trigger_rules').where('automation_id', id).update({
      trigger_type: 'segment_entered',
      segment_id: triggerSegmentId,
      scope: null,
      product_id: null,
      direction: null,
    });
    return read(id);
  }

  async function state() {
    return {
      segments: await db('segments').whereIn('id', [segmentId, replacementId]).orderBy('id'),
      rules: await db('automation_trigger_rules')
        .whereIn('automation_id', automationIds)
        .orderBy('id'),
    };
  }

  function activation(automation: Automation) {
    const { actions, edges } = automation;
    return agent
      .put(`automations/${automation.id}`)
      .body({ automations: [{ status: 'active', actions, edges }] });
  }

  function queryAttempt({
    request,
    predicate,
  }: {
    request: PromiseLike<unknown>;
    predicate: (query: { sql: string; bindings?: unknown[] }) => boolean;
  }) {
    const pending = Promise.withResolvers<void>();
    const timeout = setTimeout(
      () => pending.reject(new Error('Expected locking query was not attempted')),
      10_000,
    );
    const listener = (query: { sql: string; bindings?: unknown[] }) => {
      if (predicate(query)) {
        pending.resolve();
      }
    };
    db.on('query', listener);
    const response = Promise.resolve(request);
    const attempted = Promise.race([pending.promise, response.then(() => pending.promise)]).finally(
      () => {
        clearTimeout(timeout);
        db.removeListener('query', listener);
      },
    );
    return { response, attempted };
  }

  async function settleTransaction({
    transaction,
    pending,
  }: {
    transaction: Knex.Transaction;
    pending: Array<Promise<unknown> | undefined>;
  }) {
    if (!transaction.isCompleted()) {
      await transaction.rollback();
    }
    await Promise.allSettled(pending);
  }

  const locksAutomationChanges = ({ sql, bindings }: { sql: string; bindings?: unknown[] }) =>
    sql.includes('from `settings`') &&
    sql.includes('for update') &&
    !!bindings?.includes('site_uuid');

  it('clears references from inactive and archived automations', async function () {
    const before = await Promise.all([
      configure({ id: automationIds[0], status: 'inactive', segmentId }),
      configure({ id: automationIds[1], status: 'archived', segmentId }),
    ]);
    await agent.delete(`segments/${segmentId}`).expectStatus(204);
    assert.equal(await db('segments').where('id', segmentId).first(), undefined);
    for (const original of before) {
      const saved = await read(original.id);
      assert.equal(saved.status, original.status);
      assert.deepEqual(saved.trigger_rules, [
        {
          trigger_type: 'segment_entered',
          segment_id: null,
          scope: null,
          product_id: null,
          direction: null,
        },
      ]);
      assert.deepEqual(saved.actions, original.actions);
      assert.deepEqual(saved.edges, original.edges);
    }
  });

  it('rejects deletion when an active automation uses the segment', async function () {
    await configure({ id: automationIds[0], status: 'active', segmentId });
    await configure({ id: automationIds[1], status: 'inactive', segmentId });
    const before = await state();
    const { body } = await agent.delete(`segments/${segmentId}`).expectStatus(422);
    assert.equal(body.errors[0].code, 'SEGMENT_IN_ACTIVE_AUTOMATION');
    assert.deepEqual(await state(), before);
  });

  it('lists the active automations it triggers in its usage', async function () {
    const triggered = await configure({ id: automationIds[0], status: 'active', segmentId });
    await configure({ id: automationIds[1], status: 'inactive', segmentId });

    const { body } = await agent.get(`segments/${segmentId}/?include=usage`).expectStatus(200);

    assert.deepEqual(body.segments[0].usage, {
      posts: [],
      automations: [{ id: triggered.id, name: triggered.name }],
    });
  });

  it('requires a replacement segment before publishing', async function () {
    const original = await configure({ id: automationIds[0], status: 'inactive', segmentId });
    const unrelated = await configure({
      id: automationIds[1],
      status: 'inactive',
      segmentId: replacementId,
    });
    await agent.delete(`segments/${segmentId}`).expectStatus(204);
    assert.deepEqual(await read(unrelated.id), unrelated);
    const deleted = await read(original.id);
    await activation(deleted).expectStatus(422);
    await agent
      .put(`automations/${original.id}`)
      .body({ automations: [{ ...deleted, status: 'active' }] })
      .expectStatus(422);
    await agent
      .put(`automations/${original.id}`)
      .body({ automations: [{ ...original, status: 'active' }] })
      .expectStatus(422);
    assert.equal((await read(original.id)).status, 'inactive');
    const { body } = await agent
      .put(`automations/${original.id}`)
      .body({
        automations: [
          {
            ...deleted,
            status: 'active',
            trigger_rules: [
              {
                trigger_type: 'segment_entered',
                segment_id: replacementId,
                scope: null,
                product_id: null,
                direction: null,
              },
            ],
          },
        ],
      })
      .expectStatus(200);
    assert.equal(body.automations[0].status, 'active');
    assert.equal(body.automations[0].trigger_rules[0].segment_id, replacementId);
    assert.deepEqual(body.automations[0].actions, original.actions);
    assert.deepEqual(body.automations[0].edges, original.edges);
  });

  it('rolls back segment deletion with the caller transaction', async function () {
    await configure({ id: automationIds[0], status: 'inactive', segmentId });
    const before = await state();
    await assert.rejects(
      db.transaction(async (transacting) => {
        await segments.default.service.destroy(context, segmentId, transacting);
        assert.equal(await transacting('segments').where('id', segmentId).first(), undefined);
        assert.equal(
          (
            await transacting('automation_trigger_rules')
              .where('automation_id', automationIds[0])
              .first()
          ).segment_id,
          null,
        );
        throw new Error('Roll back deletion');
      }),
      /Roll back deletion/,
    );
    assert.deepEqual(await state(), before);
  });

  it('rejects activation after segment deletion', async function () {
    const original = await configure({ id: automationIds[0], status: 'inactive', segmentId });
    const deletion = await db.transaction();
    let publish: Promise<unknown> | undefined;
    try {
      await segments.default.service.destroy(context, segmentId, deletion);
      // Watch only the activation, after the deletion has acquired its lock.
      const activationAttempt = queryAttempt({
        request: activation(original).expectStatus(422),
        predicate: locksAutomationChanges,
      });
      publish = activationAttempt.response;
      await activationAttempt.attempted;
      await deletion.commit();
      await publish;
      const saved = await read(original.id);
      assert.equal(saved.status, 'inactive');
      assert.equal(saved.trigger_rules[0].trigger_type, 'segment_entered');
      assert.equal(await db('segments').where('id', segmentId).first(), undefined);
    } finally {
      await settleTransaction({ transaction: deletion, pending: [publish] });
    }
  });

  it('rejects segment deletion after activation', async function () {
    const original = await configure({ id: automationIds[0], status: 'inactive', segmentId });
    const before = await state();
    const blocker = await db.transaction();
    let publish: Promise<unknown> | undefined;
    let remove: Promise<unknown> | undefined;
    try {
      await blocker('segments').where('id', segmentId).forUpdate().first();
      const activationAttempt = queryAttempt({
        request: activation(original).expectStatus(200),
        predicate: ({ sql, bindings }) =>
          sql.includes('from `segments`') &&
          sql.includes('for update') &&
          !!bindings?.includes(segmentId),
      });
      publish = activationAttempt.response;
      await activationAttempt.attempted;
      const deletionAttempt = queryAttempt({
        request: agent.delete(`segments/${segmentId}`).expectStatus(422),
        predicate: locksAutomationChanges,
      });
      remove = deletionAttempt.response;
      await deletionAttempt.attempted;
      await blocker.commit();
      await Promise.all([publish, remove]);
      assert.equal((await read(original.id)).status, 'active');
      assert.deepEqual(await state(), before);
    } finally {
      await settleTransaction({ transaction: blocker, pending: [publish, remove] });
    }
  });
});
