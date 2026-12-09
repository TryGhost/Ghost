import ObjectId from 'bson-objectid';
import assert from 'node:assert/strict';
import type { Knex } from 'knex';
import { randomUUID } from 'node:crypto';
import { onTestFinished } from 'vitest';
import { type DatabaseDate, fromDatabaseDate } from '../../../../core/server/lib/db-types/date';
import type {
  ActionToInsert,
  EdgeRow,
  EmailRecipientToInsert,
  LockedRunStep,
  RunStepToInsert,
} from '../../../../core/server/services/automations/automations-repository-2';
import { createDatabaseAutomationsRepository2 } from '../../../../core/server/services/automations/database-automations-repository-2';
// @ts-expect-error This module lacks type definitions.
import testUtils from '../../../utils';
import { alphabeticalDescribe } from '../../../utils/alphabetical-describe';
// @ts-expect-error This module lacks type definitions.
import * as dbUtils from '../../../utils/db-utils';

describe('database automations repository', function () {
  const knex: Knex = testUtils.knex;

  const createdAt = new Date('2026-01-02T03:04:05Z');
  const updatedAt = new Date('2026-01-03T04:05:06Z');
  const readyAt = new Date('2026-01-04T05:06:07Z');
  const now = createdAt;
  const later = updatedAt;

  const createAutomation = (id = ObjectId().toHexString()) => ({
    id,
    name: `Test automation ${id}`,
    status: 'active',
    created_at: now,
  });

  const createMember = (id: string) => ({
    id,
    uuid: randomUUID(),
    transient_id: randomUUID(),
    email: `${id}@example.com`,
    status: 'free',
    created_at: now,
    updated_at: now,
  });

  const createAction = (automationId: string) => ({
    id: ObjectId().toHexString(),
    automation_id: automationId,
    type: 'wait',
    created_at: now,
    updated_at: now,
    deleted_at: null as string | null,
  });

  const createRevision = (actionId: string) => ({
    id: ObjectId().toHexString(),
    action_id: actionId,
    created_at: now,
    wait_hours: 1 as number | null,
  });

  const createRun = (automationId: string, memberId: string) => ({
    id: ObjectId().toHexString(),
    automation_id: automationId,
    member_id: memberId,
    member_email: `${memberId}@example.com`,
    created_at: now,
    updated_at: later,
  });

  const createRunStep = (runId: string, revisionId: string): RunStepToInsert => ({
    id: ObjectId().toHexString(),
    automation_run_id: runId,
    automation_action_revision_id: revisionId,
    created_at: createdAt,
    updated_at: updatedAt,
    ready_at: readyAt,
    priority: 10,
  });

  const useEmailClickFixture = () => {
    const repository = createDatabaseAutomationsRepository2({ knex });
    let automationId: string;
    let actionId: string;
    let memberId: string;
    let runId: string;
    let revisionIds: string[];
    let stepId: string;
    let recipientId: string;

    beforeEach(async function () {
      const automation = createAutomation();
      const action = createAction(automation.id);
      const member = createMember(ObjectId().toHexString());
      const run = createRun(automation.id, member.id);
      const revisions = [createRevision(action.id), createRevision(action.id)];
      revisions[1].created_at = later;
      const step = createRunStep(run.id, revisions[0].id);
      automationId = automation.id;
      actionId = action.id;
      memberId = member.id;
      runId = run.id;
      revisionIds = revisions.map((revision) => revision.id);
      stepId = step.id;
      recipientId = ObjectId().toHexString();
      await knex('automations').insert(automation);
      await knex('members').insert(member);
      await knex('automation_actions').insert(action);
      await knex('automation_action_revisions').insert(revisions);
      await knex('automation_runs').insert(run);
      await knex('automation_run_steps').insert(step);
      await knex('automated_email_recipients').insert({
        id: recipientId,
        automation_action_revision_id: revisionIds[0],
        automation_run_step_id: stepId,
        member_id: memberId,
        member_uuid: member.uuid,
        member_email: member.email,
        track_clicks: true,
        created_at: now,
      });
    });

    afterEach(async function () {
      await knex('automated_email_recipients')
        .whereIn('automation_action_revision_id', revisionIds)
        .delete();
      await knex('automation_run_steps').where('id', stepId).delete();
      await knex('automation_runs').where('id', runId).delete();
      await knex('automation_action_revisions').whereIn('id', revisionIds).delete();
      await knex('automation_actions').where('id', actionId).delete();
      await knex('automations').where('id', automationId).delete();
      await knex('members').where('id', memberId).delete();
    });

    const findEmailRecipientForClick = (connection: Knex | Knex.Transaction = knex) =>
      repository.findEmailRecipientForClick(connection, {
        automationActionRevisionId: revisionIds[0],
        automationRunStepId: stepId,
        memberId,
      });

    return {
      repository,
      findEmailRecipientForClick,
      get memberId() {
        return memberId;
      },
      get revisionIds() {
        return revisionIds;
      },
      get stepId() {
        return stepId;
      },
      get recipientId() {
        return recipientId;
      },
    };
  };

  const useEmailTrackingFixture = () => {
    const fixture = useEmailClickFixture();
    const ids: Record<string, string> = {};
    const earlier = new Date('2026-01-01T00:00:00Z');
    const laterEvent = new Date('2026-02-01T00:00:00Z');

    const getRecipient = async (id: string) => {
      const row = await knex('automated_email_recipients').where({ id }).first();
      return {
        deliveredAt: row.delivered_at === null ? null : fromDatabaseDate(row.delivered_at),
        openedAt: row.opened_at === null ? null : fromDatabaseDate(row.opened_at),
      };
    };

    beforeEach(async function () {
      ids.unopened = fixture.recipientId;
      ids.opened = ObjectId().toHexString();
      ids.other = ObjectId().toHexString();
      ids.missing = ObjectId().toHexString();
      const recipient = await knex('automated_email_recipients')
        .where('id', fixture.recipientId)
        .first();
      await knex('automated_email_recipients').insert([
        { ...recipient, id: ids.opened, delivered_at: earlier, opened_at: earlier },
        { ...recipient, id: ids.other },
      ]);
      await knex('automation_action_revisions')
        .where('id', fixture.revisionIds[1])
        .update({ email_opened_count: 5 });
    });

    return { repository: fixture.repository, fixture, ids, earlier, laterEvent, getRecipient };
  };

  // Two pending steps in one run, locked by the same runner.
  const useLockedRunStepsFixture = () => {
    const startedAt = new Date('2026-01-05T00:00:00Z');
    const lockedAt = new Date('2026-01-05T00:00:01Z');
    const changedAt = new Date('2026-01-06T00:00:00Z');
    const retryAt = new Date('2026-01-07T00:00:00Z');
    let automationId: string;
    let actionId: string;
    let revisionId: string;
    let memberId: string;
    let runId: string;
    let step: LockedRunStep;
    let otherStepId: string;

    const getStep = async (id: string) => {
      const row = await knex('automation_run_steps').where({ id }).first();
      const toDate = (value: DatabaseDate | null) =>
        value === null ? null : fromDatabaseDate(value);
      return {
        status: row.status,
        locked_by: row.locked_by,
        locked_at: toDate(row.locked_at),
        started_at: toDate(row.started_at),
        finished_at: toDate(row.finished_at),
        ready_at: toDate(row.ready_at),
        updated_at: toDate(row.updated_at),
        step_attempts: row.step_attempts,
      };
    };

    beforeEach(async function () {
      const automation = createAutomation();
      const action = createAction(automation.id);
      const revision = createRevision(action.id);
      const member = createMember(ObjectId().toHexString());
      const run = createRun(automation.id, member.id);
      const lockedStep = {
        ...createRunStep(run.id, revision.id),
        status: 'pending',
        locked_by: 'runner-lock',
        locked_at: lockedAt,
        started_at: startedAt,
        step_attempts: 1,
      };
      // Same lock and run, so only the step ID distinguishes it.
      const otherStep = { ...lockedStep, id: ObjectId().toHexString() };
      automationId = automation.id;
      actionId = action.id;
      revisionId = revision.id;
      memberId = member.id;
      runId = run.id;
      step = { id: lockedStep.id, locked_by: lockedStep.locked_by };
      otherStepId = otherStep.id;
      await knex('automations').insert(automation);
      await knex('members').insert(member);
      await knex('automation_actions').insert(action);
      await knex('automation_action_revisions').insert(revision);
      await knex('automation_runs').insert(run);
      await knex('automation_run_steps').insert([lockedStep, otherStep]);
    });

    afterEach(async function () {
      await knex('automation_run_steps').where('automation_run_id', runId).delete();
      await knex('automation_runs').where('id', runId).delete();
      await knex('automation_action_revisions').where('id', revisionId).delete();
      await knex('automation_actions').where('id', actionId).delete();
      await knex('automations').where('id', automationId).delete();
      await knex('members').where('id', memberId).delete();
    });

    return {
      startedAt,
      lockedAt,
      changedAt,
      retryAt,
      getStep,
      get step() {
        return step;
      },
      get otherStepId() {
        return otherStepId;
      },
    };
  };

  beforeAll(async function () {
    await dbUtils.reset({ truncate: true });
    await testUtils.setup('default')();
  });

  describe('alphabetical key order', function () {
    it('keeps its keys in alphabetical order for consistency', function () {
      const repository = createDatabaseAutomationsRepository2({ knex });

      const actual = Object.keys(repository);
      const expected = actual.toSorted();

      expect(actual).toEqual(expected);
    });
  });

  alphabeticalDescribe('fetchAndLockMembers', function () {
    let repository: ReturnType<typeof createDatabaseAutomationsRepository2>;
    let automationId: string;
    let otherAutomationId: string;
    let memberId: string;
    let otherMemberId: string;

    beforeEach(async function () {
      repository = createDatabaseAutomationsRepository2({ knex });
      automationId = ObjectId().toHexString();
      otherAutomationId = ObjectId().toHexString();
      memberId = ObjectId().toHexString();
      otherMemberId = ObjectId().toHexString();
      await knex('automations').insert(createAutomation(automationId));
      await knex('members').insert(createMember(memberId));
    });

    afterEach(async function () {
      await knex('automation_runs')
        .whereIn('automation_id', [automationId, otherAutomationId])
        .delete();
      await knex('automations').whereIn('id', [automationId, otherAutomationId]).delete();
      await knex('members').whereIn('id', [memberId, otherMemberId]).delete();
    });

    it('returns each existing member once with current emails', async function () {
      await knex('members').insert(createMember(otherMemberId));
      await knex('members').where('id', memberId).update({ email: 'changed@example.com' });
      const members = await repository.withTransaction((trx) =>
        repository.fetchAndLockMembers(trx, [otherMemberId, memberId, memberId, 'missing']),
      );
      expect(members).toHaveLength(2);
      expect(members).toEqual(
        expect.arrayContaining([
          { id: memberId, email: 'changed@example.com' },
          { id: otherMemberId, email: `${otherMemberId}@example.com` },
        ]),
      );
      expect(await repository.fetchAndLockMembers(knex, [])).toEqual([]);
      expect(await repository.fetchAndLockMembers(knex, ['missing'])).toEqual([]);
    });

    it('locks members until the transaction ends', async function () {
      await knex('members').insert(createMember(otherMemberId));

      const trx = await knex.transaction();
      onTestFinished(async () => {
        await trx.rollback();
      });

      await repository.fetchAndLockMembers(trx, [otherMemberId, memberId]);

      for (const id of [memberId, otherMemberId]) {
        // Use `NOWAIT` to immediately fail if another transaction holds this row's lock.
        await repository.withTransaction(async (otherTrx) => {
          await expect(
            otherTrx('members').where({ id }).forUpdate().noWait().first(),
          ).rejects.toMatchObject({ code: 'ER_LOCK_NOWAIT' });
        });
      }

      await trx.commit();

      await repository.withTransaction(async (otherTrx) => {
        await expect(
          otherTrx('members').where('id', memberId).forUpdate().noWait().first(),
        ).resolves.toBeDefined();
      });
    });
  });

  alphabeticalDescribe('findAutomationMemberEnrollments', function () {
    let repository: ReturnType<typeof createDatabaseAutomationsRepository2>;
    let automationId: string;
    let otherAutomationId: string;
    let memberId: string;
    let otherMemberId: string;

    beforeEach(async function () {
      repository = createDatabaseAutomationsRepository2({ knex });
      automationId = ObjectId().toHexString();
      otherAutomationId = ObjectId().toHexString();
      memberId = ObjectId().toHexString();
      otherMemberId = ObjectId().toHexString();
      await knex('automations').insert(createAutomation(automationId));
      await knex('members').insert(createMember(memberId));
    });

    afterEach(async function () {
      await knex('automation_runs')
        .whereIn('automation_id', [automationId, otherAutomationId])
        .delete();
      await knex('automations').whereIn('id', [automationId, otherAutomationId]).delete();
      await knex('members').whereIn('id', [memberId, otherMemberId]).delete();
    });

    it('returns prior automation enrollments', async function () {
      await knex('members').insert(createMember(otherMemberId));
      await knex('automations').insert(createAutomation(otherAutomationId));
      await knex('automation_runs').insert([
        createRun(automationId, memberId),
        createRun(automationId, memberId),
        createRun(otherAutomationId, otherMemberId),
      ]);

      const result = await repository.findAutomationMemberEnrollments(
        knex,
        [automationId, otherAutomationId],
        [memberId, otherMemberId],
      );
      expect(result).toHaveLength(2);
      expect(result).toEqual(
        expect.arrayContaining([
          { automation_id: automationId, member_id: memberId },
          { automation_id: otherAutomationId, member_id: otherMemberId },
        ]),
      );

      expect(
        await repository.findAutomationMemberEnrollments(knex, [automationId], [otherMemberId]),
      ).toEqual([]);
    });

    it('returns no pairs for empty inputs', async function () {
      expect(await repository.findAutomationMemberEnrollments(knex, [], [memberId])).toEqual([]);
      expect(await repository.findAutomationMemberEnrollments(knex, [automationId], [])).toEqual(
        [],
      );
    });
  });

  alphabeticalDescribe('findEmailRecipientForClick', function () {
    const fixture = useEmailClickFixture();
    const { repository, findEmailRecipientForClick } = fixture;

    it('returns the matching recipient with null or parsed click timestamp', async function () {
      expect(await findEmailRecipientForClick()).toEqual({
        id: fixture.recipientId,
        clicked_at: null,
      });

      await knex('automated_email_recipients')
        .where('id', fixture.recipientId)
        .update({ clicked_at: now });

      expect(await findEmailRecipientForClick()).toEqual({
        id: fixture.recipientId,
        clicked_at: now,
      });
    });

    it.each(['automationActionRevisionId', 'automationRunStepId', 'memberId'] as const)(
      'does not match a different %s',
      async function (field) {
        expect(
          await repository.findEmailRecipientForClick(knex, {
            automationActionRevisionId: fixture.revisionIds[0],
            automationRunStepId: fixture.stepId,
            memberId: fixture.memberId,
            [field]: ObjectId().toHexString(),
          }),
        ).toBeUndefined();
      },
    );

    it('does not return recipients with tracking disabled', async function () {
      await knex('automated_email_recipients')
        .where('id', fixture.recipientId)
        .update('track_clicks', false);

      expect(await findEmailRecipientForClick()).toBeUndefined();
    });

    it('locks the recipient until transaction completion', async function () {
      const trx = await knex.transaction();

      try {
        await findEmailRecipientForClick(trx);
        await repository.withTransaction(async (otherTrx) => {
          await expect(
            otherTrx('automated_email_recipients')
              .where('id', fixture.recipientId)
              .forUpdate()
              .noWait()
              .first(),
          ).rejects.toMatchObject({ code: 'ER_LOCK_NOWAIT' });
        });
      } finally {
        await trx.rollback();
      }
    });
  });

  alphabeticalDescribe('findFirstActionRevisions', function () {
    let repository: ReturnType<typeof createDatabaseAutomationsRepository2>;
    let automationIds: string[];
    let actionIds: string[];
    let tierIds: string[];
    let labelIds: string[];

    const insertAction = async (
      automationId: string,
      actionOverrides: Partial<ReturnType<typeof createAction>> = {},
      revisionOverrides: Partial<ReturnType<typeof createRevision>> = {},
    ) => {
      const action = { ...createAction(automationId), ...actionOverrides };
      const revision = { ...createRevision(action.id), ...revisionOverrides };
      actionIds.push(action.id);
      await knex('automation_actions').insert(action);
      await knex('automation_action_revisions').insert(revision);
      return {
        automation_id: automationId,
        action_id: action.id,
        automation_action_revision_id: revision.id,
        type: action.type,
        wait_hours: revision.wait_hours,
      };
    };

    const insertAutomation = async (
      overrides: Partial<ReturnType<typeof createAutomation>> & {
        rulesToCreate?: 'free' | 'all_paid' | 'none';
      } = {},
    ) => {
      const { rulesToCreate = 'free', ...automationOverrides } = overrides;
      const automation = { ...createAutomation(), ...automationOverrides };
      automationIds.push(automation.id);
      await knex('automations').insert(automation);
      const rules =
        rulesToCreate === 'none'
          ? []
          : [
              {
                id: ObjectId().toHexString(),
                automation_id: automation.id,
                created_at: now,
                trigger_type:
                  rulesToCreate === 'free' ? 'free_signup' : 'paid_subscription_started',
                scope: rulesToCreate === 'free' ? null : 'any_paid_tier',
                product_id: null,
                direction: null,
              },
            ];
      if (rules.length > 0) {
        await knex('automation_trigger_rules').insert(rules);
      }
      return await insertAction(automation.id);
    };

    const insertTier = async () => {
      const id = ObjectId().toHexString();
      tierIds.push(id);
      await knex('products').insert({
        id,
        name: `Test tier ${id}`,
        slug: id,
        type: 'paid',
        created_at: now,
      });
      return id;
    };

    const insertAutomationTriggerTiers = async (automationId: string, productIds: string[]) => {
      await knex('automation_trigger_rules').insert(
        productIds.map((product_id) => ({
          id: ObjectId().toHexString(),
          automation_id: automationId,
          created_at: now,
          trigger_type: 'paid_subscription_started',
          scope: 'specific_paid_tier',
          product_id,
          direction: null,
        })),
      );
    };

    const insertLabel = async () => {
      const id = ObjectId().toHexString();
      labelIds.push(id);
      await knex('labels').insert({ id, name: id, slug: id, created_at: now });
      return id;
    };

    const insertAutomationTriggerLabels = async (automationId: string, ids: string[]) => {
      await knex('automation_trigger_rules').insert(
        ids.map((label_id) => ({
          id: ObjectId().toHexString(),
          automation_id: automationId,
          created_at: now,
          trigger_type: 'label_added',
          label_id,
        })),
      );
    };

    const findFirstActionRevisions = (memberStatus: 'free' | 'paid', memberTierIds: string[]) =>
      repository.withConnection((connection) =>
        repository.findFirstActionRevisions(connection, {
          eventName: 'membership_started',
          memberStatus,
          memberTierIds,
        }),
      );

    it('finds automations when members leave a selected tier and join another or become free', async function () {
      const basic = await insertTier();
      const premium = await insertTier();
      const first = await insertAutomation({ rulesToCreate: 'none' });
      const rule = (direction: string, scope: string, productId: string | null) => ({
        id: ObjectId().toHexString(),
        automation_id: first.automation_id,
        created_at: now,
        trigger_type: 'paid_subscription_changed',
        direction,
        scope,
        product_id: productId,
      });
      await knex('automation_trigger_rules').insert([
        rule('from', 'specific_paid_tier', basic),
        rule('to', 'specific_paid_tier', premium),
      ]);
      const find = (status: 'free' | 'paid', before: string[], after: string[]) =>
        repository.withConnection((connection) =>
          repository.findFirstActionRevisions(connection, {
            eventName: 'paid_subscription_changed',
            memberStatus: status,
            memberTierIds: after,
            previousMemberTierIds: before,
          }),
        );
      expect(await find('paid', [basic], [premium])).toEqual([first]);
      expect(await find('paid', [basic, premium], [premium])).toEqual([]);
      expect(await find('paid', [basic], [basic])).toEqual([]);
      await knex('automation_trigger_rules')
        .where({ automation_id: first.automation_id, direction: 'to' })
        .update({ scope: 'free', product_id: null });
      expect(await find('free', [basic], [])).toEqual([first]);
      expect(await find('paid', [basic, premium], [premium])).toEqual([]);
      await knex('automations').where('id', first.automation_id).update({ status: 'inactive' });
      expect(await find('free', [basic], [])).toEqual([]);
    });

    it('does not start Any paid tier automations when members switch between selected To tiers', async function () {
      const silver = await insertTier();
      const gold = await insertTier();
      const platinum = await insertTier();
      const first = await insertAutomation({ rulesToCreate: 'none' });
      await knex('automation_trigger_rules').insert(
        [
          { direction: 'from', scope: 'any_paid_tier', product_id: null },
          { direction: 'to', scope: 'specific_paid_tier', product_id: gold },
          { direction: 'to', scope: 'specific_paid_tier', product_id: platinum },
        ].map((rule) => ({
          ...rule,
          id: ObjectId().toHexString(),
          automation_id: first.automation_id,
          created_at: now,
          trigger_type: 'paid_subscription_changed',
        })),
      );
      const find = (before: string[], after: string[]) =>
        repository.withConnection((connection) =>
          repository.findFirstActionRevisions(connection, {
            eventName: 'paid_subscription_changed',
            memberStatus: 'paid',
            memberTierIds: after,
            previousMemberTierIds: before,
          }),
        );
      expect(await find([], [gold])).toEqual([]);
      expect(await find([gold], [platinum])).toEqual([]);
      expect(await find([platinum], [gold])).toEqual([]);
      expect(await find([silver, gold], [platinum])).toEqual([]);
      expect(await find([silver], [gold])).toEqual([first]);
      expect(await find([silver], [platinum])).toEqual([first]);
    });

    beforeEach(function () {
      repository = createDatabaseAutomationsRepository2({ knex });
      automationIds = [];
      actionIds = [];
      tierIds = [];
      labelIds = [];
    });

    afterEach(async function () {
      await knex('automation_action_edges').whereIn('source_action_id', actionIds).delete();
      await knex('automation_action_revisions').whereIn('action_id', actionIds).delete();
      await knex('automation_actions').whereIn('id', actionIds).delete();
      await knex('automations').whereIn('id', automationIds).delete();
      await knex('products').whereIn('id', tierIds).delete();
      await knex('labels').whereIn('id', labelIds).delete();
    });

    it('uses current trigger rules for matching', async function () {
      const first = await insertAutomation();
      await knex('automation_trigger_rules')
        .where('automation_id', first.automation_id)
        .update({ trigger_type: 'paid_subscription_started', scope: 'any_paid_tier' });
      assert.deepEqual(await findFirstActionRevisions('free', []), []);
      assert.deepEqual(await findFirstActionRevisions('paid', []), [first]);
    });

    it('returns an empty array when there are no automations', async function () {
      await expect(findFirstActionRevisions('free', [])).resolves.toEqual([]);
    });

    it('rejects unknown action types from the database', async function () {
      const action = await insertAutomation();
      await knex('automation_actions').where('id', action.action_id).update({ type: 'unknown' });

      await expect(findFirstActionRevisions('free', [])).rejects.toThrow();
    });

    it('rejects wait actions without wait hours', async function () {
      const action = await insertAutomation();
      await knex('automation_action_revisions')
        .where('id', action.automation_action_revision_id)
        .update({ wait_hours: null });

      await expect(findFirstActionRevisions('free', [])).rejects.toThrow();
    });

    it('rejects email actions with wait hours', async function () {
      const action = await insertAutomation();
      await knex('automation_actions').where('id', action.action_id).update({ type: 'send_email' });

      await expect(findFirstActionRevisions('free', [])).rejects.toThrow();
    });

    it('returns only free automations for free members, even with tier IDs', async function () {
      const free = await insertAutomation();
      await insertAutomation({ rulesToCreate: 'all_paid' });
      const selected = await insertAutomation({ rulesToCreate: 'none' });
      const tierId = await insertTier();
      await insertAutomationTriggerTiers(selected.automation_id, [tierId]);

      await expect(findFirstActionRevisions('free', [tierId])).resolves.toEqual([free]);
    });

    it('returns only all-paid automations for paid members without tier IDs', async function () {
      await insertAutomation();
      const paid = await insertAutomation({ rulesToCreate: 'all_paid' });
      await insertAutomation({ rulesToCreate: 'none' });

      await expect(findFirstActionRevisions('paid', [])).resolves.toEqual([paid]);
    });

    it('returns matching selected-tier and all-paid automations without duplicates', async function () {
      await insertAutomation();
      const paid = await insertAutomation({ rulesToCreate: 'all_paid' });
      const selected = await insertAutomation({ rulesToCreate: 'none' });
      const unmatched = await insertAutomation({ rulesToCreate: 'none' });
      await insertAutomation({ rulesToCreate: 'none' });
      const firstTierId = await insertTier();
      const secondTierId = await insertTier();
      const otherTierId = await insertTier();
      await insertAutomationTriggerTiers(selected.automation_id, [firstTierId, secondTierId]);
      await insertAutomationTriggerTiers(unmatched.automation_id, [otherTierId]);

      await expect(findFirstActionRevisions('paid', [firstTierId, secondTierId])).resolves.toEqual([
        paid,
        selected,
      ]);
    });

    it.each(['inactive', 'archived'])(
      'excludes %s automations for every tier scope',
      async function (status) {
        const free = await insertAutomation();
        const paid = await insertAutomation({ rulesToCreate: 'all_paid' });
        await insertAutomation({ status });
        await insertAutomation({ status, rulesToCreate: 'all_paid' });
        const selected = await insertAutomation({ status, rulesToCreate: 'none' });
        const tierId = await insertTier();
        await insertAutomationTriggerTiers(selected.automation_id, [tierId]);

        await expect(findFirstActionRevisions('free', [])).resolves.toEqual([free]);
        await expect(findFirstActionRevisions('paid', [tierId])).resolves.toEqual([paid]);
      },
    );

    it('finds label-added automations', async function () {
      const labelId = await insertLabel();
      const first = await insertAutomation({ rulesToCreate: 'none' });
      const inactive = await insertAutomation({
        status: 'inactive',
        rulesToCreate: 'none',
      });
      const archived = await insertAutomation({
        status: 'archived',
        rulesToCreate: 'none',
      });
      const otherEvent = await insertAutomation();
      await insertAutomationTriggerLabels(first.automation_id, [labelId, labelId]);
      await insertAutomationTriggerLabels(inactive.automation_id, [labelId]);
      await insertAutomationTriggerLabels(archived.automation_id, [labelId]);
      await knex('automation_trigger_rules')
        .where('automation_id', otherEvent.automation_id)
        .update({ label_id: labelId });

      expect(
        await repository.findFirstActionRevisions(knex, { eventName: 'label_added', labelId }),
      ).toEqual([first]);
      expect(
        await repository.findFirstActionRevisions(knex, {
          eventName: 'label_added',
          labelId: ObjectId().toHexString(),
        }),
      ).toEqual([]);
    });

    it('returns first actions and excludes actions with active predecessors', async function () {
      const first = await insertAutomation();
      const next = await insertAction(first.automation_id);
      await knex('automation_action_edges').insert({
        source_action_id: first.action_id,
        target_action_id: next.action_id,
      });

      await expect(findFirstActionRevisions('free', [])).resolves.toEqual([first]);
    });

    it('excludes deleted actions and treats their successors as first actions', async function () {
      const deleted = await insertAutomation();
      await knex('automation_actions').where('id', deleted.action_id).update({ deleted_at: later });
      const next = await insertAction(deleted.automation_id);
      await knex('automation_action_edges').insert({
        source_action_id: deleted.action_id,
        target_action_id: next.action_id,
      });

      await expect(findFirstActionRevisions('free', [])).resolves.toEqual([next]);
    });

    it('excludes automations without actions', async function () {
      const automation = createAutomation();
      automationIds.push(automation.id);
      await knex('automations').insert(automation);

      await expect(findFirstActionRevisions('free', [])).resolves.toEqual([]);
    });

    it('excludes actions without revisions', async function () {
      const automation = createAutomation();
      automationIds.push(automation.id);
      await knex('automations').insert(automation);
      const action = createAction(automation.id);
      actionIds.push(action.id);
      await knex('automation_actions').insert(action);

      await expect(findFirstActionRevisions('free', [])).resolves.toEqual([]);
    });

    it('returns the latest revision of each first action', async function () {
      const first = await insertAutomation();
      const latest = { ...createRevision(first.action_id), created_at: later, wait_hours: 24 };
      await knex('automation_action_revisions').insert(latest);
      const email = await insertAction(
        first.automation_id,
        { type: 'send_email' },
        { wait_hours: null },
      );

      await expect(findFirstActionRevisions('free', [])).resolves.toEqual([
        { ...first, automation_action_revision_id: latest.id, wait_hours: 24 },
        email,
      ]);
    });

    it('orders first actions by creation time, then ID for ties', async function () {
      const laterAction = await insertAutomation();
      await knex('automation_actions')
        .where('id', laterAction.action_id)
        .update({ created_at: later });
      const higherId = await insertAction(laterAction.automation_id, {
        id: 'ffffffffffffffffffffffff',
      });
      const lowerId = await insertAction(laterAction.automation_id, {
        id: '000000000000000000000001',
      });

      await expect(findFirstActionRevisions('free', [])).resolves.toEqual([
        lowerId,
        higherId,
        laterAction,
      ]);
    });
  });

  alphabeticalDescribe('findNextActionRevision', function () {
    const repository = createDatabaseAutomationsRepository2({ knex });
    let automationId: string;
    let actionIds: string[];

    const insertAction = async (
      type: 'wait' | 'send_email',
      revisions: Partial<ReturnType<typeof createRevision>>[] = [{}],
    ) => {
      const action = { ...createAction(automationId), type };
      actionIds.push(action.id);
      await knex('automation_actions').insert(action);
      const rows = revisions.map((overrides) => ({
        ...createRevision(action.id),
        wait_hours: type === 'wait' ? 1 : null,
        ...overrides,
      }));
      await knex('automation_action_revisions').insert(rows);
      return { actionId: action.id, revisionIds: rows.map((row) => row.id) };
    };

    const connect = async (sourceActionId: string, targetActionId: string) => {
      await knex('automation_action_edges').insert({
        source_action_id: sourceActionId,
        target_action_id: targetActionId,
      });
    };

    beforeEach(async function () {
      automationId = ObjectId().toHexString();
      actionIds = [];
      await knex('automations').insert(createAutomation(automationId));
    });

    afterEach(async function () {
      await knex('automation_action_edges').whereIn('source_action_id', actionIds).delete();
      await knex('automation_action_revisions').whereIn('action_id', actionIds).delete();
      await knex('automation_actions').whereIn('id', actionIds).delete();
      await knex('automations').where('id', automationId).delete();
    });

    it('returns the latest revision of the next action', async function () {
      const email = await insertAction('send_email');
      const wait = await insertAction('wait', [
        { wait_hours: 24 },
        { wait_hours: 72, created_at: later },
      ]);
      const last = await insertAction('send_email');
      await connect(email.actionId, wait.actionId);
      await connect(wait.actionId, last.actionId);

      await expect(repository.findNextActionRevision(knex, email.actionId)).resolves.toEqual({
        action_id: wait.actionId,
        automation_action_revision_id: wait.revisionIds[1],
        type: 'wait',
        wait_hours: 72,
      });
      await expect(repository.findNextActionRevision(knex, wait.actionId)).resolves.toEqual({
        action_id: last.actionId,
        automation_action_revision_id: last.revisionIds[0],
        type: 'send_email',
        wait_hours: null,
      });
    });

    it('returns null for the last action or a deleted next action', async function () {
      const first = await insertAction('wait');
      const deleted = await insertAction('send_email');
      await connect(first.actionId, deleted.actionId);
      await knex('automation_actions').where('id', deleted.actionId).update({ deleted_at: later });

      await expect(repository.findNextActionRevision(knex, first.actionId)).resolves.toBeNull();
      await expect(repository.findNextActionRevision(knex, deleted.actionId)).resolves.toBeNull();
    });

    it.each(['inactive', 'archived'])(
      'returns null when the automation is %s',
      async function (status) {
        const first = await insertAction('wait');
        const next = await insertAction('send_email');
        await connect(first.actionId, next.actionId);
        await knex('automations').where('id', automationId).update({ status });

        await expect(repository.findNextActionRevision(knex, first.actionId)).resolves.toBeNull();
      },
    );
  });

  alphabeticalDescribe('getMemberEnrollments', function () {
    it('returns automation enrollments for the requested member', async function () {
      const repository = createDatabaseAutomationsRepository2({ knex });
      const automations = [createAutomation(), createAutomation(), createAutomation()];
      automations[1].status = 'archived';
      const automationIds = automations.map(({ id }) => id);
      const memberId = ObjectId().toHexString();
      const otherMemberId = ObjectId().toHexString();
      const memberIds = [memberId, otherMemberId];
      onTestFinished(async () => {
        await knex('automation_runs').whereIn('automation_id', automationIds).delete();
        await knex('automations').whereIn('id', automationIds).delete();
        await knex('members').whereIn('id', memberIds).delete();
      });
      await knex('automations').insert(automations);
      await knex('members').insert(memberIds.map(createMember));
      await knex('automation_runs').insert([
        createRun(automationIds[0], memberId),
        createRun(automationIds[0], memberId),
        createRun(automationIds[1], memberId),
        createRun(automationIds[2], otherMemberId),
      ]);

      assert.deepEqual(
        (await repository.getMemberEnrollments(knex, memberId)).sort(),
        automationIds.slice(0, 2).sort(),
      );
      assert.deepEqual(await repository.getMemberEnrollments(knex, ObjectId().toHexString()), []);
    });
  });

  alphabeticalDescribe('getNumberOfAutomations', function () {
    it('returns the number of automations', async function () {
      const repository = createDatabaseAutomationsRepository2({ knex });

      const result = await repository.withConnection((connection) =>
        repository.getNumberOfAutomations(connection),
      );

      expect(result).toBe(0);
    });
  });

  alphabeticalDescribe('hasActiveLabelAddedTrigger', function () {
    const repository = createDatabaseAutomationsRepository2({ knex });

    it('returns false when no trigger rules exist for the label', async function () {
      expect(await repository.hasActiveLabelAddedTrigger(knex, ObjectId().toHexString())).toBe(
        false,
      );
    });

    it.each([
      { status: 'active', triggerType: 'label_added', expected: true },
      { status: 'active', triggerType: 'label_added', otherLabel: true, expected: false },
      { status: 'inactive', triggerType: 'label_added', expected: false },
      { status: 'archived', triggerType: 'label_added', expected: false },
      { status: 'active', triggerType: 'free_signup', expected: false },
    ])(
      'matches label triggers according to status, type and label: %j',
      async function ({ status, triggerType, otherLabel, expected }) {
        const trx = await knex.transaction();
        onTestFinished(async () => {
          await trx.rollback();
        });
        const labelId = ObjectId().toHexString();
        const automation = createAutomation();
        await trx('labels').insert({ id: labelId, name: labelId, slug: labelId, created_at: now });
        await trx('automations').insert({ ...automation, status });
        await trx('automation_trigger_rules').insert({
          id: ObjectId().toHexString(),
          automation_id: automation.id,
          created_at: now,
          trigger_type: triggerType,
          label_id: labelId,
        });

        const requestedLabel = otherLabel ? ObjectId().toHexString() : labelId;
        expect(await repository.hasActiveLabelAddedTrigger(trx, requestedLabel)).toBe(expected);
      },
    );
  });

  alphabeticalDescribe('incrementEmailClickedCount', function () {
    const fixture = useEmailClickFixture();
    const { repository } = fixture;

    it.each([null, 0, 5])(
      'increments a count initially set to %s and leaves other revisions unchanged',
      async function (count) {
        await knex('automation_action_revisions')
          .where('id', fixture.revisionIds[0])
          .update({ email_clicked_count: count });

        await repository.incrementEmailClickedCount(knex, fixture.revisionIds[0]);

        const rows = await knex('automation_action_revisions')
          .whereIn('id', fixture.revisionIds)
          .select('id', 'email_clicked_count');
        expect(rows.find((row) => row.id === fixture.revisionIds[0])?.email_clicked_count).toBe(
          (count ?? 0) + 1,
        );
        expect(
          rows.find((row) => row.id === fixture.revisionIds[1])?.email_clicked_count,
        ).toBeNull();
      },
    );
  });

  alphabeticalDescribe('incrementEmailOpenedCount', function () {
    const { fixture, repository } = useEmailTrackingFixture();

    it('increments unset and existing counts without touching other revisions', async function () {
      await repository.incrementEmailOpenedCount(knex, fixture.revisionIds[0], 2);
      expect(
        await knex('automation_action_revisions')
          .select('id', 'email_opened_count')
          .whereIn('id', fixture.revisionIds)
          .orderBy('id'),
      ).toEqual(
        [
          { id: fixture.revisionIds[0], email_opened_count: 2 },
          { id: fixture.revisionIds[1], email_opened_count: 5 },
        ].sort((a, b) => a.id.localeCompare(b.id)),
      );

      await repository.incrementEmailOpenedCount(knex, fixture.revisionIds[1], 3);
      expect(
        (await knex('automation_action_revisions').where({ id: fixture.revisionIds[1] }).first())
          .email_opened_count,
      ).toBe(8);
    });
  });

  alphabeticalDescribe('incrementEmailSentCount', function () {
    const fixture = useEmailClickFixture();
    const { repository } = fixture;

    it.each([null, 0, 5])(
      'increments a count initially set to %s and leaves other revisions unchanged',
      async function (count) {
        await knex('automation_action_revisions')
          .where('id', fixture.revisionIds[0])
          .update({ email_sent_count: count });

        await repository.incrementEmailSentCount(knex, fixture.revisionIds[0], 3);

        const rows = await knex('automation_action_revisions')
          .whereIn('id', fixture.revisionIds)
          .select('id', 'email_sent_count');
        expect(rows.find((row) => row.id === fixture.revisionIds[0])?.email_sent_count).toBe(
          (count ?? 0) + 3,
        );
        expect(rows.find((row) => row.id === fixture.revisionIds[1])?.email_sent_count).toBeNull();
      },
    );
  });

  alphabeticalDescribe('insertActions', function () {
    let repository: ReturnType<typeof createDatabaseAutomationsRepository2>;
    let automationId: string;

    const createActionToInsert = (type: ActionToInsert['type']): ActionToInsert => ({
      id: ObjectId().toHexString(),
      automation_id: automationId,
      type,
      created_at: createdAt,
      updated_at: updatedAt,
    });

    const findActions = async () => {
      const rows = await knex('automation_actions')
        .select('id', 'automation_id', 'type', 'created_at', 'updated_at')
        .where('automation_id', automationId)
        .orderBy('id');
      return rows.map((row) => ({
        ...row,
        created_at: row.created_at,
        updated_at: row.updated_at,
      }));
    };

    beforeEach(async function () {
      repository = createDatabaseAutomationsRepository2({ knex });
      automationId = ObjectId().toHexString();
      await knex('automations').insert(createAutomation(automationId));
    });

    afterEach(async function () {
      await knex('automation_actions').where('automation_id', automationId).delete();
      await knex('automations').where('id', automationId).delete();
    });

    it('inserts multiple actions with their types and timestamps', async function () {
      const actions = [createActionToInsert('wait'), createActionToInsert('send_email')];

      await repository.withConnection((connection) =>
        repository.insertActions(connection, actions),
      );

      await expect(findActions()).resolves.toEqual(
        actions.toSorted((a, b) => a.id.localeCompare(b.id)),
      );
    });

    it('leaves existing actions unchanged when given an empty array', async function () {
      const action = createActionToInsert('wait');

      await repository.insertActions(knex, [action]);
      await repository.insertActions(knex, []);

      await expect(findActions()).resolves.toEqual([action]);
    });
  });

  alphabeticalDescribe('insertEmailRecipients', function () {
    const fixture = useEmailClickFixture();
    const { repository } = fixture;

    const createRecipientToInsert = (): EmailRecipientToInsert => ({
      id: ObjectId().toHexString(),
      created_at: createdAt,
      updated_at: updatedAt,
      member_id: fixture.memberId,
      member_uuid: '00000000-0000-4000-8000-000000000001',
      member_email: 'member@example.com',
      member_name: 'Test Member',
      automation_action_revision_id: fixture.revisionIds[0],
      automation_run_step_id: fixture.stepId,
      mailgun_message_id: 'mailgun-message-id',
      track_clicks: true,
      track_opens: true,
    });

    const findRecipient = async (id: string) => {
      const row = await knex('automated_email_recipients').where({ id }).first();
      return (
        row && {
          ...row,
          created_at: fromDatabaseDate(row.created_at),
          updated_at: fromDatabaseDate(row.updated_at),
        }
      );
    };

    it('inserts a recipient with its tracking settings and timestamps', async function () {
      const recipient = createRecipientToInsert();

      await repository.insertEmailRecipients(knex, [recipient]);

      expect(await findRecipient(recipient.id)).toEqual({
        ...recipient,
        automated_email_id: null,
        delivered_at: null,
        opened_at: null,
        clicked_at: null,
        track_clicks: 1,
        track_opens: 1,
      });
    });

    it('inserts a recipient without a Mailgun message ID or member name', async function () {
      const { mailgun_message_id: _mailgunMessageId, ...recipient } = {
        ...createRecipientToInsert(),
        member_name: null,
        track_clicks: false,
        track_opens: false,
      };

      await repository.insertEmailRecipients(knex, [recipient]);

      expect(await findRecipient(recipient.id)).toMatchObject({
        mailgun_message_id: null,
        member_name: null,
        track_clicks: 0,
        track_opens: 0,
      });
    });

    it('inserts several recipients together, with and without Mailgun message IDs', async function () {
      const withId = { ...createRecipientToInsert(), mailgun_message_id: 'first-message-id' };
      const { mailgun_message_id: _mailgunMessageId, ...withoutId } = createRecipientToInsert();

      await repository.insertEmailRecipients(knex, [withId, withoutId]);
      await repository.insertEmailRecipients(knex, []);

      expect(await findRecipient(withId.id)).toMatchObject({
        mailgun_message_id: 'first-message-id',
      });
      expect(await findRecipient(withoutId.id)).toMatchObject({
        mailgun_message_id: null,
        automation_run_step_id: fixture.stepId,
      });
    });

    it('rolls back the sent count with a failed insert in the same transaction', async function () {
      const recipient = {
        ...createRecipientToInsert(),
        automation_run_step_id: ObjectId().toHexString(),
      };

      await expect(
        repository.withTransaction(async (trx) => {
          await repository.incrementEmailSentCount(trx, fixture.revisionIds[0], 1);
          await repository.insertEmailRecipients(trx, [recipient]);
        }),
      ).rejects.toThrow(/foreign key/i);

      expect(
        (await knex('automation_action_revisions').where('id', fixture.revisionIds[0]).first())
          .email_sent_count,
      ).toBeNull();
      expect(await findRecipient(recipient.id)).toBeUndefined();
    });
  });

  alphabeticalDescribe('insertRunSteps', function () {
    let repository: ReturnType<typeof createDatabaseAutomationsRepository2>;
    let automationId: string;
    let memberId: string;
    let actionId: string;
    let revisionId: string;
    let runId: string;

    const findRunSteps = async () => {
      const rows = await knex('automation_run_steps')
        .select(
          'id',
          'automation_run_id',
          'automation_action_revision_id',
          'created_at',
          'updated_at',
          'ready_at',
          'priority',
        )
        .where('automation_run_id', runId)
        .orderBy('id');
      return rows.map((row) => ({
        ...row,
        created_at: fromDatabaseDate(row.created_at),
        updated_at: fromDatabaseDate(row.updated_at),
        ready_at: fromDatabaseDate(row.ready_at),
      }));
    };

    beforeEach(async function () {
      repository = createDatabaseAutomationsRepository2({ knex });
      automationId = ObjectId().toHexString();
      memberId = ObjectId().toHexString();
      actionId = ObjectId().toHexString();
      revisionId = ObjectId().toHexString();
      runId = ObjectId().toHexString();
      await knex('automations').insert(createAutomation(automationId));
      await knex('members').insert(createMember(memberId));
      await knex('automation_actions').insert({ ...createAction(automationId), id: actionId });
      await knex('automation_action_revisions').insert({
        ...createRevision(actionId),
        id: revisionId,
      });
      await knex('automation_runs').insert({ ...createRun(automationId, memberId), id: runId });
    });

    afterEach(async function () {
      await knex('automation_run_steps').where('automation_run_id', runId).delete();
      await knex('automation_runs').where('id', runId).delete();
      await knex('automation_action_revisions').where('id', revisionId).delete();
      await knex('automation_actions').where('id', actionId).delete();
      await knex('automations').where('id', automationId).delete();
      await knex('members').where('id', memberId).delete();
    });

    it('inserts multiple run steps', async function () {
      const steps = [
        createRunStep(runId, revisionId),
        { ...createRunStep(runId, revisionId), ready_at: new Date(readyAt.getTime() + 3600000) },
      ];
      await repository.withConnection((connection) => repository.insertRunSteps(connection, steps));
      await expect(findRunSteps()).resolves.toEqual(
        steps.toSorted((a, b) => a.id.localeCompare(b.id)),
      );
    });

    it('leaves existing run steps unchanged when given an empty array', async function () {
      const step = createRunStep(runId, revisionId);
      await repository.withConnection((connection) =>
        repository.insertRunSteps(connection, [step]),
      );
      await repository.withConnection((connection) => repository.insertRunSteps(connection, []));
      await expect(findRunSteps()).resolves.toHaveLength(1);
    });
  });

  alphabeticalDescribe('insertRuns', function () {
    let repository: ReturnType<typeof createDatabaseAutomationsRepository2>;
    let automationId: string;
    let memberId: string;

    const findRuns = async () => {
      const rows = await knex('automation_runs')
        .where({ automation_id: automationId })
        .orderBy('id');
      return rows.map((row) => ({
        ...row,
        created_at: fromDatabaseDate(row.created_at),
        updated_at: fromDatabaseDate(row.updated_at),
      }));
    };

    beforeEach(async function () {
      repository = createDatabaseAutomationsRepository2({ knex });
      automationId = ObjectId().toHexString();
      memberId = ObjectId().toHexString();
      await knex('automations').insert(createAutomation(automationId));
      await knex('members').insert(createMember(memberId));
    });

    afterEach(async function () {
      await knex('automation_runs').where('automation_id', automationId).delete();
      await knex('automations').where('id', automationId).delete();
      await knex('members').where('id', memberId).delete();
    });

    it('inserts multiple runs', async function () {
      const runs = [
        createRun(automationId, memberId),
        { ...createRun(automationId, memberId), member_email: 'other@example.com' },
      ];
      await repository.withConnection((connection) => repository.insertRuns(connection, runs));
      await expect(findRuns()).resolves.toEqual(
        runs
          .toSorted((a, b) => a.id.localeCompare(b.id))
          .map((run) => ({ ...run, created_at: createdAt, updated_at: updatedAt })),
      );
    });

    it('leaves existing runs unchanged when given an empty array', async function () {
      const run = createRun(automationId, memberId);
      await repository.withConnection((connection) => repository.insertRuns(connection, [run]));
      await repository.withConnection((connection) => repository.insertRuns(connection, []));
      await expect(findRuns()).resolves.toHaveLength(1);
    });
  });

  alphabeticalDescribe('isAutomationActiveForRunStep', function () {
    const isAutomationActiveForRunStep = async (status: string) => {
      const repository = createDatabaseAutomationsRepository2({ knex });

      const automation = { ...createAutomation(), status };
      const member = createMember(ObjectId().toHexString());
      const action = createAction(automation.id);
      const revision = createRevision(action.id);
      const run = createRun(automation.id, member.id);
      const step = createRunStep(run.id, revision.id);

      await knex('automations').insert(automation);
      await knex('members').insert(member);
      await knex('automation_actions').insert(action);
      await knex('automation_action_revisions').insert(revision);
      await repository.insertRuns(knex, [run]);
      await repository.insertRunSteps(knex, [step]);

      return await repository.isAutomationActiveForRunStep(knex, step.id);
    };

    it('resolves with true if the associated automation is active', async function () {
      await expect(isAutomationActiveForRunStep('active')).resolves.toBe(true);
    });

    it.each(['inactive', 'archived'])(
      'resolves with false if the associated automation is %s',
      async function (status) {
        await expect(isAutomationActiveForRunStep(status)).resolves.toBe(false);
      },
    );
  });

  alphabeticalDescribe('loadEdgeRows', function () {
    let repository: ReturnType<typeof createDatabaseAutomationsRepository2>;
    let automationId: string;
    let otherAutomationId: string;
    let actions: ReturnType<typeof createAction>[];

    const insertEdges = async (edges: ReadonlyArray<EdgeRow>) => {
      await knex('automation_action_edges').insert(edges);
    };

    beforeEach(async function () {
      repository = createDatabaseAutomationsRepository2({ knex });

      automationId = ObjectId().toHexString();
      otherAutomationId = ObjectId().toHexString();
      actions = [
        createAction(automationId),
        createAction(automationId),
        createAction(automationId),
        createAction(otherAutomationId),
        createAction(otherAutomationId),
      ];

      await knex('automations').insert([
        createAutomation(automationId),
        createAutomation(otherAutomationId),
      ]);
      await knex('automation_actions').insert(actions);
    });

    afterEach(async function () {
      const actionIds = actions.map((action) => action.id);
      await knex('automation_action_edges').whereIn('source_action_id', actionIds).delete();
      await knex('automation_actions').whereIn('id', actionIds).delete();
      await knex('automations').whereIn('id', [automationId, otherAutomationId]).delete();
    });

    it('returns an empty array when the automation has no edges', async function () {
      await expect(repository.loadEdgeRows(knex, automationId)).resolves.toEqual([]);
    });

    it('returns edges scoped to the automation', async function () {
      const [first, second, third] = actions;
      const edges = [
        { source_action_id: first.id, target_action_id: second.id },
        { source_action_id: first.id, target_action_id: third.id },
        { source_action_id: second.id, target_action_id: third.id },
      ];
      const excludedEdges = [
        { source_action_id: actions[3].id, target_action_id: actions[4].id },
        { source_action_id: first.id, target_action_id: actions[3].id },
        { source_action_id: actions[3].id, target_action_id: first.id },
      ];
      await insertEdges([...edges, ...excludedEdges]);

      const result = await repository.withConnection((connection) =>
        repository.loadEdgeRows(connection, automationId),
      );

      const compareEdges = (a: Readonly<EdgeRow>, b: Readonly<EdgeRow>) =>
        a.source_action_id.localeCompare(b.source_action_id) ||
        a.target_action_id.localeCompare(b.target_action_id);
      expect(result.toSorted(compareEdges)).toEqual(edges.toSorted(compareEdges));
    });

    it.each([0, 1])('excludes edges when action %i is soft-deleted', async function (index) {
      await insertEdges([{ source_action_id: actions[0].id, target_action_id: actions[1].id }]);
      await knex('automation_actions').where('id', actions[index].id).update({ deleted_at: now });

      await expect(repository.loadEdgeRows(knex, automationId)).resolves.toEqual([]);
    });
  });

  alphabeticalDescribe('lockActionRevisions', function () {
    const fixture = useEmailClickFixture();
    const { repository } = fixture;

    it('accepts an empty list', async function () {
      await expect(repository.lockActionRevisions(knex, [])).resolves.toBeUndefined();
    });

    it('locks every unique revision from an iterable until transaction completion', async function () {
      const ids = [fixture.revisionIds[1], fixture.revisionIds[0], fixture.revisionIds[1]];
      const trx = await knex.transaction();

      try {
        await repository.lockActionRevisions(trx, ids);
        for (const id of fixture.revisionIds) {
          await repository.withTransaction(async (otherTrx) => {
            await expect(
              otherTrx('automation_action_revisions').where({ id }).forUpdate().noWait().first(),
            ).rejects.toMatchObject({ code: 'ER_LOCK_NOWAIT' });
          });
        }
      } finally {
        await trx.rollback();
      }
    });
  });

  alphabeticalDescribe('lockNotYetOpenedEmailRecipients', function () {
    const { repository, ids } = useEmailTrackingFixture();

    it('returns an empty set without querying for an empty list', async function () {
      const query = vi.fn();
      knex.on('query', query);
      onTestFinished(() => {
        knex.off('query', query);
      });

      expect(await repository.lockNotYetOpenedEmailRecipients(knex, [])).toEqual(new Set());

      expect(query).not.toHaveBeenCalled();
    });

    it('returns only requested, existing recipients without an open timestamp', async function () {
      await repository.withTransaction(async (connection) => {
        expect(
          await repository.lockNotYetOpenedEmailRecipients(connection, [
            ids.unopened,
            ids.opened,
            ids.missing,
          ]),
        ).toEqual(new Set([ids.unopened]));
      });
    });

    it('locks unopened recipients until the transaction ends', async function () {
      const trx = await knex.transaction();
      const recipientIds = [ids.unopened, ids.other];

      try {
        expect(await repository.lockNotYetOpenedEmailRecipients(trx, recipientIds)).toEqual(
          new Set(recipientIds),
        );

        for (const id of recipientIds) {
          await repository.withTransaction(async (otherTrx) => {
            await expect(
              otherTrx('automated_email_recipients').where({ id }).forUpdate().noWait().first(),
            ).rejects.toMatchObject({ code: 'ER_LOCK_NOWAIT' });
          });
        }

        await trx.commit();

        for (const id of recipientIds) {
          await repository.withTransaction(async (otherTrx) => {
            await expect(
              otherTrx('automated_email_recipients').where({ id }).forUpdate().noWait().first(),
            ).resolves.toMatchObject({ id });
          });
        }
      } finally {
        await trx.rollback();
      }
    });
  });

  alphabeticalDescribe('lockOwnedRunSteps', function () {
    const repository = createDatabaseAutomationsRepository2({ knex });
    const fixture = useLockedRunStepsFixture();

    it('returns only the steps still pending and locked by their runner', async function () {
      const finished = { id: fixture.otherStepId, locked_by: fixture.step.locked_by };
      await knex('automation_run_steps').where('id', finished.id).update({ status: 'finished' });

      await expect(
        repository.withTransaction((trx) =>
          repository.lockOwnedRunSteps(trx, [
            fixture.step,
            finished,
            { id: ObjectId().toHexString(), locked_by: fixture.step.locked_by },
          ]),
        ),
      ).resolves.toEqual(new Set([fixture.step.id]));
      await expect(
        repository.withTransaction((trx) =>
          repository.lockOwnedRunSteps(trx, [{ ...fixture.step, locked_by: 'stale-runner-lock' }]),
        ),
      ).resolves.toEqual(new Set());
      await expect(repository.lockOwnedRunSteps(knex, [])).resolves.toEqual(new Set());
    });

    it('matches each step against its own runner', async function () {
      await knex('automation_run_steps')
        .where('id', fixture.otherStepId)
        .update({ locked_by: 'other-runner-lock' });

      await expect(
        repository.withTransaction((trx) =>
          repository.lockOwnedRunSteps(trx, [
            fixture.step,
            { id: fixture.otherStepId, locked_by: 'other-runner-lock' },
          ]),
        ),
      ).resolves.toEqual(new Set([fixture.step.id, fixture.otherStepId]));
    });

    it('locks the requested steps, and no others, until the transaction ends', async function () {
      const trx = await knex.transaction();
      onTestFinished(async () => {
        if (!trx.isCompleted()) {
          await trx.rollback();
        }
      });

      await repository.lockOwnedRunSteps(trx, [fixture.step]);

      // Use `NOWAIT` to immediately fail if another transaction holds a row's lock.
      const lockWithoutWaiting = (id: string) =>
        repository.withTransaction((otherTrx) =>
          otherTrx('automation_run_steps').where('id', id).forUpdate().noWait().first(),
        );
      await expect(lockWithoutWaiting(fixture.step.id)).rejects.toMatchObject({
        code: 'ER_LOCK_NOWAIT',
      });
      await expect(lockWithoutWaiting(fixture.otherStepId)).resolves.toBeDefined();

      await trx.commit();

      await expect(lockWithoutWaiting(fixture.step.id)).resolves.toBeDefined();
    });
  });

  alphabeticalDescribe('setEmailRecipientClickedAt', function () {
    const fixture = useEmailClickFixture();
    const { repository, findEmailRecipientForClick } = fixture;

    it('sets only the first timestamp and returns whether a row changed', async function () {
      expect(await repository.setEmailRecipientClickedAt(knex, fixture.recipientId, now)).toBe(
        true,
      );

      expect(await repository.setEmailRecipientClickedAt(knex, fixture.recipientId, later)).toBe(
        false,
      );

      expect(await findEmailRecipientForClick()).toEqual({
        id: fixture.recipientId,
        clicked_at: now,
      });
    });

    it('returns false for a missing recipient', async function () {
      expect(await repository.setEmailRecipientClickedAt(knex, ObjectId().toHexString(), now)).toBe(
        false,
      );
    });
  });

  alphabeticalDescribe('setEmailRecipientDeliveredAndOpenedAt', function () {
    const { repository, ids, earlier, laterEvent, getRecipient } = useEmailTrackingFixture();

    it('does not query when neither timestamp is supplied', async function () {
      const query = vi.fn();
      knex.on('query', query);
      onTestFinished(() => {
        knex.off('query', query);
      });

      await repository.setEmailRecipientDeliveredAndOpenedAt(knex, ids.unopened, {});

      expect(query).not.toHaveBeenCalled();
    });

    it('sets both timestamps', async function () {
      await repository.setEmailRecipientDeliveredAndOpenedAt(knex, ids.unopened, {
        deliveredAt: earlier,
        openedAt: laterEvent,
      });

      expect(await getRecipient(ids.unopened)).toEqual({
        deliveredAt: earlier,
        openedAt: laterEvent,
      });
    });

    it('updates delivery and open timestamps independently', async function () {
      await repository.setEmailRecipientDeliveredAndOpenedAt(knex, ids.unopened, {
        deliveredAt: earlier,
      });
      expect(await getRecipient(ids.unopened)).toEqual({ deliveredAt: earlier, openedAt: null });

      await repository.setEmailRecipientDeliveredAndOpenedAt(knex, ids.unopened, {
        openedAt: laterEvent,
      });
      expect(await getRecipient(ids.unopened)).toEqual({
        deliveredAt: earlier,
        openedAt: laterEvent,
      });
    });

    it('preserves earliest timestamps for later and repeated events', async function () {
      for (const timestamp of [laterEvent, earlier]) {
        await repository.setEmailRecipientDeliveredAndOpenedAt(knex, ids.opened, {
          deliveredAt: timestamp,
          openedAt: timestamp,
        });
        expect(await getRecipient(ids.opened)).toEqual({ deliveredAt: earlier, openedAt: earlier });
      }
    });

    it('replaces timestamps with earlier events', async function () {
      await knex('automated_email_recipients')
        .where({ id: ids.opened })
        .update({ delivered_at: laterEvent, opened_at: laterEvent });
      await repository.setEmailRecipientDeliveredAndOpenedAt(knex, ids.opened, {
        deliveredAt: earlier,
        openedAt: earlier,
      });
      expect(await getRecipient(ids.opened)).toEqual({ deliveredAt: earlier, openedAt: earlier });
    });

    it('ignores unknown recipients', async function () {
      await repository.setEmailRecipientDeliveredAndOpenedAt(knex, ids.missing, {
        deliveredAt: earlier,
        openedAt: earlier,
      });

      expect(
        await knex('automated_email_recipients')
          .whereIn('id', [ids.unopened, ids.opened, ids.other])
          .count('* as count')
          .first(),
      ).toEqual({
        count: 3,
      });
    });
  });

  alphabeticalDescribe('updateLockedRunSteps', function () {
    const repository = createDatabaseAutomationsRepository2({ knex });
    const fixture = useLockedRunStepsFixture();
    const { startedAt, lockedAt, changedAt, retryAt, getStep } = fixture;

    it('marks only this locked step terminal, clearing its lock and keeping its start and ready times', async function () {
      const otherBefore = await getStep(fixture.otherStepId);

      await expect(
        repository.updateLockedRunSteps(knex, [fixture.step], {
          status: 'member unsubscribed',
          finished_at: changedAt,
          updated_at: changedAt,
        }),
      ).resolves.toBe(1);

      expect(await getStep(fixture.step.id)).toEqual({
        status: 'member unsubscribed',
        locked_by: null,
        locked_at: null,
        started_at: startedAt,
        finished_at: changedAt,
        ready_at: readyAt,
        updated_at: changedAt,
        step_attempts: 1,
      });
      expect(await getStep(fixture.otherStepId)).toEqual(otherBefore);
    });

    it.each([
      { name: 'retry', changes: {}, expectedStepAttempts: 1 },
      { name: 'deferral', changes: { step_attempts: 0 }, expectedStepAttempts: 0 },
    ])(
      'returns a locked step to the queue on $name',
      async function ({ changes, expectedStepAttempts }) {
        await expect(
          repository.updateLockedRunSteps(knex, [fixture.step], {
            status: 'pending',
            started_at: null,
            finished_at: null,
            ready_at: retryAt,
            updated_at: changedAt,
            ...changes,
          }),
        ).resolves.toBe(1);

        expect(await getStep(fixture.step.id)).toEqual({
          status: 'pending',
          locked_by: null,
          locked_at: null,
          started_at: null,
          finished_at: null,
          ready_at: retryAt,
          updated_at: changedAt,
          step_attempts: expectedStepAttempts,
        });
      },
    );

    it.each([
      ['is no longer pending', { status: 'finished', finished_at: lockedAt }],
      ['was reclaimed by another runner', { locked_by: 'other-runner-lock' }],
    ])('does not update a step that %s', async function (_, takenOver) {
      await knex('automation_run_steps').where('id', fixture.step.id).update(takenOver);
      const before = await getStep(fixture.step.id);

      await expect(
        repository.updateLockedRunSteps(knex, [fixture.step], {
          status: 'pending',
          started_at: null,
          finished_at: null,
          ready_at: retryAt,
          updated_at: changedAt,
          step_attempts: 0,
        }),
      ).resolves.toBe(0);
      await expect(
        repository.updateLockedRunSteps(knex, [fixture.step], {
          status: 'failed',
          finished_at: changedAt,
          updated_at: changedAt,
        }),
      ).resolves.toBe(0);

      expect(await getStep(fixture.step.id)).toEqual(before);
    });

    it('updates only the steps each runner still owns and returns how many', async function () {
      const reclaimed = { id: fixture.otherStepId, locked_by: fixture.step.locked_by };
      await knex('automation_run_steps')
        .where('id', reclaimed.id)
        .update({ locked_by: 'other-runner-lock' });
      const reclaimedBefore = await getStep(reclaimed.id);

      await expect(
        repository.updateLockedRunSteps(knex, [fixture.step, reclaimed], {
          status: 'finished',
          finished_at: changedAt,
          updated_at: changedAt,
        }),
      ).resolves.toBe(1);

      expect(await getStep(fixture.step.id)).toMatchObject({
        status: 'finished',
        locked_by: null,
        finished_at: changedAt,
      });
      expect(await getStep(reclaimed.id)).toEqual(reclaimedBefore);
    });

    it('updates steps held by different runners', async function () {
      await knex('automation_run_steps')
        .where('id', fixture.otherStepId)
        .update({ locked_by: 'other-runner-lock' });

      await expect(
        repository.updateLockedRunSteps(
          knex,
          [fixture.step, { id: fixture.otherStepId, locked_by: 'other-runner-lock' }],
          { status: 'finished', finished_at: changedAt, updated_at: changedAt },
        ),
      ).resolves.toBe(2);
      await expect(
        repository.updateLockedRunSteps(knex, [], {
          status: 'finished',
          finished_at: changedAt,
          updated_at: changedAt,
        }),
      ).resolves.toBe(0);
    });
  });

  alphabeticalDescribe('withConnection', function () {
    it('runs the callback and returns the result', async function () {
      const repository = createDatabaseAutomationsRepository2({ knex });

      const result = await repository.withConnection(async (connection) => {
        const row = await knex.select(knex.raw("'foo bar' as value")).first();
        return row.value;
      });

      expect(result).toBe('foo bar');
    });
  });

  alphabeticalDescribe('withTransaction', function () {
    it('runs the callback and returns the result', async function () {
      const repository = createDatabaseAutomationsRepository2({ knex });

      const result = await repository.withTransaction(async (trx) => {
        await trx.raw('SAVEPOINT test_trx_check');
        await trx.raw('RELEASE SAVEPOINT test_trx_check');
        return 'foo bar';
      });

      expect(result).toBe('foo bar');
    });
  });
});
