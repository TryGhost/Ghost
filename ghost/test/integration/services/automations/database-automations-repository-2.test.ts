import ObjectId from 'bson-objectid';
import assert from 'node:assert/strict';
import createKnex, { type Knex } from 'knex';
import { createHash, randomUUID } from 'node:crypto';
import { onTestFinished } from 'vitest';
import { type DatabaseDate, fromDatabaseDate, toDatabaseDate } from '#support/database';
import { configure } from '../../../../core/server/data/db/configure-knex';
import { createTable } from '../../../../core/server/data/schema/commands';
import ghostConfig from '../../../../core/shared/config';
import urlUtils from '../../../../core/shared/url-utils';
import { createAutomationsApi2 } from '../../../../core/server/services/automations/automations-api-2';
import {
  add,
  browse,
  trackEmailClicked,
} from '../../../../core/server/services/automations/automations-api';
import type { AddAutomationData } from '../../../../core/server/services/automations/automations-schemas';
import type {
  ActionToInsert,
  EdgeRow,
  EmailRecipientToInsert,
  LockedRunStep,
  RunStepToInsert,
} from '../../../../core/server/services/automations/automations-repository-2';
import { createDatabaseAutomationsRepository2 } from '../../../../core/server/services/automations/database-automations-repository-2';
import { MEMBER_WELCOME_EMAIL_SLUGS } from '../../../../core/server/services/member-welcome-emails/constants';
import { NON_EMPTY_EMAIL_LEXICAL } from '../../../utils/automations-fixtures';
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

  const setupRunSteps = async (database = knex) => {
    const trx = await database.transaction();
    onTestFinished(async () => {
      if (!trx.isCompleted()) {
        await trx.rollback();
      }
    });
    const repository = createDatabaseAutomationsRepository2({ knex: database });
    const automation = createAutomation();
    const member = createMember(ObjectId().toHexString());
    const run = createRun(automation.id, member.id);
    const action = createAction(automation.id);
    const revision = createRevision(action.id);
    const first = createRunStep(run.id, revision.id);
    const second = { ...createRunStep(run.id, revision.id), priority: 20 };
    await trx('automations').insert(automation);
    await trx('members').insert(member);
    await trx('automation_runs').insert(run);
    await trx('automation_actions').insert(action);
    await trx('automation_action_revisions').insert(revision);
    await trx('automation_run_steps').insert([second, first]);

    return { trx, repository, automation, member, run, action, revision, first, second };
  };

  describe.each(['MySQL', 'SQLite'])('%s step timestamp boundaries', (driver) => {
    it('claims only ready steps and cancels only unlocked or stale pending steps', async () => {
      const isSqlite = driver === 'SQLite';
      const database = isSqlite
        ? createKnex(configure({ client: 'better-sqlite3', connection: { filename: ':memory:' } }))
        : knex;
      onTestFinished(async () => {
        if (isSqlite) {
          await database.destroy();
        }
      });
      if (isSqlite) {
        for (const table of [
          'automations',
          'members',
          'email_design_settings',
          'automation_actions',
          'automation_action_revisions',
          'automation_runs',
          'automation_run_steps',
        ]) {
          await createTable(table, database);
        }
      }

      const { trx, repository, automation, run, revision, first, second } =
        await setupRunSteps(database);
      const tick = isSqlite ? 1 : 1000;
      const staleLockCutoff = new Date('2026-01-04T04:36:07Z');
      const before = new Date(readyAt.getTime() - tick);
      const after = new Date(readyAt.getTime() + tick);
      const future = { ...createRunStep(run.id, revision.id), ready_at: after };
      const atLockCutoff = createRunStep(run.id, revision.id);
      const afterLockCutoff = createRunStep(run.id, revision.id);
      const earlierCreatedId = 'ffffffffffffffffffffffff';
      const laterCreatedId = '000000000000000000000001';
      await repository.insertRunSteps(trx, [future, atLockCutoff, afterLockCutoff]);
      await trx('automation_run_steps').insert({
        ...createRunStep(run.id, revision.id),
        id: earlierCreatedId,
        created_at: '2026-01-02 03:04:04',
        ready_at: '2026-01-04 05:06:07',
      });
      await trx('automation_run_steps')
        .where('id', first.id)
        .update({
          ready_at: isSqlite ? '2026-01-04T00:06:06.999-05:00' : '2026-01-04 05:06:06',
          locked_by: 'stale',
          locked_at: new Date(staleLockCutoff.getTime() - tick),
        });
      await trx('automation_run_steps')
        .where('id', second.id)
        .update({ id: laterCreatedId, priority: first.priority, ready_at: '2026-01-04 05:06:07' });
      await trx('automation_run_steps')
        .where('id', atLockCutoff.id)
        .update({ locked_by: 'current', locked_at: '2026-01-04 04:36:07' });
      await trx('automation_run_steps')
        .where('id', afterLockCutoff.id)
        .update({ locked_by: 'fresh', locked_at: new Date(staleLockCutoff.getTime() + tick) });

      const ready = (at: Date, cutoff = staleLockCutoff) =>
        repository.findReadyStepIds(trx, { limit: 10, now: at, staleLockCutoff: cutoff });
      const readyIds = [first.id, earlierCreatedId, laterCreatedId];
      assert.deepEqual(await ready(before), [first.id]);
      assert.deepEqual(await ready(readyAt), readyIds);
      assert.deepEqual(await ready(after), [...readyIds, future.id]);
      assert.deepEqual(await ready(readyAt, new Date(staleLockCutoff.getTime() + 999)), readyIds);
      assert.deepEqual(await repository.findNextPendingReadyAt(trx, staleLockCutoff), before);

      const candidateIds = [...readyIds, future.id, atLockCutoff.id, afterLockCutoff.id];
      const lockId = 'winner';
      await repository.lockReadySteps(trx, { candidateIds, lockId, now: readyAt, staleLockCutoff });
      const claimed = await repository.loadLockedSteps(trx, candidateIds, lockId);
      assert.deepEqual(
        claimed.map((step) => [step.id, step.ready_at]),
        [
          [first.id, before],
          [earlierCreatedId, readyAt],
          [laterCreatedId, readyAt],
        ],
      );
      assert.deepEqual(await repository.findNextPendingReadyAt(trx, staleLockCutoff), after);

      await trx('automation_run_steps')
        .where('id', first.id)
        .update({ locked_at: new Date(staleLockCutoff.getTime() - tick) });
      await repository.cancelPendingSteps(trx, automation.id, readyAt, staleLockCutoff);
      assert.deepEqual(
        await trx('automation_run_steps')
          .where('status', 'automation disabled')
          .orderBy('id')
          .pluck('id'),
        [first.id, future.id].sort(),
      );
      assert.equal(await repository.findNextPendingReadyAt(trx, staleLockCutoff), null);
    });
  });

  it.each([false, true])(
    'preserves MySQL DATETIME(0) behavior with fractional truncation %s',
    async (truncate) => {
      const { trx, repository, run, revision } = await setupRunSteps();
      const [session] = await trx.select<{ mode: string }[]>(trx.raw('@@SESSION.sql_mode as mode'));
      assert(session);
      const fractionalMode = 'TIME_TRUNCATE_FRACTIONAL';
      const modes = session.mode.split(',').filter((mode) => mode && mode !== fractionalMode);
      if (truncate) {
        modes.push(fractionalMode);
      }

      await trx.raw('SET SESSION sql_mode = ?', [modes.join(',')]);
      try {
        const step = {
          ...createRunStep(run.id, revision.id),
          ready_at: new Date('2026-01-04T05:06:07.750Z'),
        };
        await repository.insertRunSteps(trx, [step]);
        const stored = await trx('automation_run_steps')
          .where({ id: step.id })
          .first<{ ready_at: DatabaseDate }>('ready_at');
        assert(stored);
        assert.deepEqual(
          fromDatabaseDate(stored.ready_at),
          new Date(truncate ? '2026-01-04T05:06:07Z' : '2026-01-04T05:06:08Z'),
        );
      } finally {
        await trx.raw('SET SESSION sql_mode = ?', [session.mode]);
      }
    },
  );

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
        .orWhere('automation_run_step_id', stepId)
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

  beforeAll(async function () {
    await dbUtils.reset({ truncate: true });
    await testUtils.setup('default')();
  });

  describe('graph replacement', function () {
    const linkLexical = (url: string) =>
      JSON.stringify({
        root: { children: [{ type: 'paragraph', children: [{ type: 'link', url }] }] },
      });

    const setupGraph = async () => {
      const trx = await knex.transaction();
      onTestFinished(async () => {
        await trx.rollback();
      });
      const repository = createDatabaseAutomationsRepository2({ knex });
      const api = createAutomationsApi2({
        domainEvents: { dispatch: () => {} },
        enforceActivationLimit: async () => {},
        fakeWaitHoursMultiplier: null,
        getActivationLimit: () => null,
        getSiteId: () => 'site-a',
        getTinybirdClient: () => null,
        graphDependencies: {
          defaultEmailDesignSlug: 'default-automated-email',
          formatEmailLexical: (lexical) => urlUtils.lexicalToTransformReady(lexical, null),
        },
        labs: { isSet: () => true },
        repository: createDatabaseAutomationsRepository2({ knex: trx }),
        urlUtils,
        validateEmailLexical: async () => true,
      });
      const wait = {
        id: ObjectId().toHexString(),
        type: 'wait',
        data: { wait_hours: 5 },
      } satisfies AddAutomationData['actions'][number];
      const email = {
        id: ObjectId().toHexString(),
        type: 'send_email',
        data: {
          email_subject: 'Welcome',
          email_lexical: linkLexical(`${ghostConfig.get('url')}/archive/`),
          email_design_setting_id: 'default-automated-email',
        },
      } satisfies AddAutomationData['actions'][number];
      const edges = [{ source_action_id: wait.id, target_action_id: email.id }];
      const automation = await api.add({
        name: 'Graph replacement',
        description: '',
        status: 'inactive',
        trigger_rules: [
          { trigger_type: 'free_signup', scope: null, product_id: null, direction: null },
        ],
        actions: [wait, email],
        edges,
      });
      const storedEdges = async () =>
        await trx('automation_action_edges')
          .select('source_action_id', 'target_action_id')
          .whereIn('source_action_id', [wait.id, email.id]);
      return { trx, api, repository, automation, wait, email, edges, storedEdges };
    };

    it('reuses normalized revisions and makes changed content current while replacing edges', async function () {
      const { trx, api, repository, automation, wait, email, edges, storedEdges } =
        await setupGraph();
      const design = await trx('email_design_settings')
        .where({ slug: email.data.email_design_setting_id })
        .first<{ id: string }>('id');
      assert(design);
      const latest = '2099-04-05 06:07:08';
      const revisions = trx('automation_action_revisions').where({ action_id: email.id });
      expect(await revisions.clone().first()).toMatchObject({
        email_design_setting_id: design.id,
        email_lexical: linkLexical('__GHOST_URL__/archive/'),
      });
      await revisions.clone().update({ created_at: latest });
      await trx('automation_action_revisions').insert({
        id: 'ffffffffffffffffffffffff',
        action_id: email.id,
        created_at: '2000-01-01 00:00:00',
        email_subject: 'Older subject',
      });
      const initialRevisions = await revisions.clone().orderBy('created_at');

      await api.edit(automation.id, { status: 'inactive', actions: [wait, email], edges });
      expect(await revisions.clone().orderBy('created_at')).toEqual(initialRevisions);
      expect(
        await trx('automation_action_revisions').where({ action_id: wait.id }).select('id'),
      ).toHaveLength(1);

      const newWait = { ...wait, id: ObjectId().toHexString(), data: { wait_hours: 11 } };
      const changedEmail = { ...email, data: { ...email.data, email_subject: 'New subject' } };
      const replacementEdges = [{ source_action_id: email.id, target_action_id: newWait.id }];
      const updated = await api.edit(automation.id, {
        status: 'inactive',
        actions: [newWait, changedEmail],
        edges: replacementEdges,
      });

      assert(updated);
      expect(updated.edges).toEqual(replacementEdges);
      expect(await storedEdges()).toEqual(replacementEdges);
      expect(updated.actions).toEqual(
        expect.arrayContaining([
          newWait,
          expect.objectContaining({
            ...changedEmail,
            data: { ...changedEmail.data, email_design_setting_id: design.id },
          }),
        ]),
      );
      const [current] = await repository.loadLatestActionRevisions(trx, [email.id]);
      expect(current).toMatchObject({
        created_at: new Date('2099-04-05T06:07:09Z'),
        email_subject: 'New subject',
      });
      expect(await trx('automation_actions').where({ id: wait.id }).first()).toMatchObject({
        deleted_at: expect.any(Date),
      });
      expect(await repository.loadLatestActionRevisions(trx, [wait.id])).toMatchObject([
        { wait_hours: 5 },
      ]);
      await assert.rejects(
        api.edit(automation.id, { status: 'inactive', actions: [wait], edges: [] }),
        { errorType: 'ValidationError', property: 'actions.id' },
      );
    });

    it('rolls back status, graph, rules and step cancellation when the edited detail cannot be built', async function () {
      const { trx, api, repository, automation, wait, email, edges, storedEdges } =
        await setupGraph();
      const revision = await trx('automation_action_revisions')
        .where({ action_id: wait.id })
        .first<{ id: string }>('id');
      assert(revision);
      const member = createMember(ObjectId().toHexString());
      const run = createRun(automation.id, member.id);
      const pendingStep = createRunStep(run.id, revision.id);
      await trx('members').insert(member);
      await trx('automation_runs').insert(run);
      await trx('automation_run_steps').insert(pendingStep);

      const newWait = { ...wait, id: ObjectId().toHexString() };
      await assert.rejects(
        api.edit(automation.id, {
          name: 'Not saved',
          status: 'archived',
          trigger_rules: [],
          actions: [newWait, { ...email, data: { ...email.data, email_subject: 'Not saved' } }],
          edges: [{ source_action_id: newWait.id, target_action_id: email.id }],
        }),
        { message: `No trigger rules for automation ${automation.id}` },
      );
      expect(await repository.loadAutomation(trx, automation.id)).toMatchObject({
        name: automation.name,
        status: automation.status,
      });
      expect(await repository.loadExistingActionIds(trx, [newWait.id])).toEqual([]);
      expect(await repository.loadUndeletedActions(trx, automation.id)).toEqual(
        expect.arrayContaining([
          { id: wait.id, type: wait.type },
          { id: email.id, type: email.type },
        ]),
      );
      expect(await repository.loadLatestActionRevisions(trx, [email.id])).toMatchObject([
        { email_subject: email.data.email_subject },
      ]);
      expect(await storedEdges()).toEqual(edges);
      expect(await repository.loadTriggerRuleDefinitions(trx, automation.id)).toEqual(
        automation.trigger_rules,
      );
      expect(await trx('automation_run_steps').where({ id: pendingStep.id }).first()).toMatchObject(
        {
          status: 'pending',
          finished_at: null,
        },
      );
    });
  });

  describe('alphabetical key order', function () {
    it('keeps its keys in alphabetical order for consistency', function () {
      const repository = createDatabaseAutomationsRepository2({ knex });

      const actual = Object.keys(repository);
      const expected = actual.toSorted();

      expect(actual).toEqual(expected);
    });
  });

  alphabeticalDescribe('automationExists', function () {
    it('finds automations of any status', async function () {
      const repository = createDatabaseAutomationsRepository2({ knex });
      const automation = createAutomation();
      const archived = { ...createAutomation(), status: 'archived' };
      const trx = await knex.transaction();
      onTestFinished(async () => {
        await trx.rollback();
      });
      await trx('automations').insert([automation, archived]);

      expect(await repository.automationExists(trx, automation.id)).toBe(true);
      expect(await repository.automationExists(trx, archived.id)).toBe(true);
      expect(await repository.automationExists(trx, ObjectId().toHexString())).toBe(false);
    });
  });

  alphabeticalDescribe('automationHasAction', function () {
    it('finds non-deleted actions of the requested automation', async function () {
      const repository = createDatabaseAutomationsRepository2({ knex });
      const automation = createAutomation();
      const other = createAutomation();
      const action = createAction(automation.id);
      const deleted = { ...createAction(automation.id), deleted_at: '2026-01-05 00:00:00' };
      const trx = await knex.transaction();
      onTestFinished(async () => {
        await trx.rollback();
      });
      await trx('automations').insert([automation, other]);
      await trx('automation_actions').insert([action, deleted]);

      expect(await repository.automationHasAction(trx, automation.id, action.id)).toBe(true);
      expect(await repository.automationHasAction(trx, other.id, action.id)).toBe(false);
      expect(await repository.automationHasAction(trx, automation.id, deleted.id)).toBe(false);
      expect(
        await repository.automationHasAction(trx, automation.id, ObjectId().toHexString()),
      ).toBe(false);
    });
  });

  alphabeticalDescribe('cancelPendingSteps', function () {
    it('cancels a stale lock but leaves a lock exactly at the cutoff pending', async function () {
      const { trx, repository, automation, first, second } = await setupRunSteps();
      const cutoff = new Date('2026-01-04T04:36:07Z');
      await trx('automation_run_steps')
        .where({ id: first.id })
        .update({ locked_by: 'stale', locked_at: new Date('2026-01-04T04:36:06Z') });
      await trx('automation_run_steps')
        .where({ id: second.id })
        .update({ locked_by: 'current', locked_at: cutoff });

      await repository.cancelPendingSteps(trx, automation.id, readyAt, cutoff);

      expect(await trx('automation_run_steps').where({ id: first.id }).first()).toMatchObject({
        status: 'automation disabled',
        locked_by: null,
        locked_at: null,
        finished_at: readyAt,
        updated_at: readyAt,
      });
      expect(await trx('automation_run_steps').where({ id: second.id }).first()).toMatchObject({
        status: 'pending',
        locked_by: 'current',
        locked_at: cutoff,
        finished_at: null,
      });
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

  alphabeticalDescribe('findAutomatedEmailRecipientsByMailgunIds', function () {
    it('returns no recipients for no Mailgun message IDs', async function () {
      const repository = createDatabaseAutomationsRepository2({ knex });
      expect(await repository.findAutomatedEmailRecipientsByMailgunIds(knex, [])).toEqual([]);
    });

    it('returns matching automated recipients', async function () {
      const { trx, repository, member, action, revision } = await setupRunSteps();
      const secondRevision = { ...createRevision(action.id), created_at: later };
      await trx('automation_action_revisions').insert(secondRevision);

      const createRecipient = (revisionId: string | null) => ({
        id: ObjectId().toHexString(),
        automation_action_revision_id: revisionId,
        mailgun_message_id: randomUUID(),
      });
      const first = createRecipient(revision.id);
      const second = createRecipient(secondRevision.id);
      const nonAutomated = createRecipient(null);
      const unmatched = createRecipient(revision.id);
      await trx('automated_email_recipients').insert(
        [first, second, nonAutomated, unmatched].map((recipient) => ({
          ...recipient,
          member_id: member.id,
          member_uuid: member.uuid,
          member_email: member.email,
          created_at: now,
        })),
      );

      const recipients = await repository.findAutomatedEmailRecipientsByMailgunIds(trx, [
        first.mailgun_message_id,
        second.mailgun_message_id,
        nonAutomated.mailgun_message_id,
      ]);

      expect(recipients).toHaveLength(2);
      expect(recipients).toEqual(expect.arrayContaining([first, second]));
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

    it('selects the lowest ID when multiple deliveries match', async function () {
      const id = '000000000000000000000001';
      const recipient = await knex('automated_email_recipients')
        .where('id', fixture.recipientId)
        .first();
      await knex('automated_email_recipients').insert({ ...recipient, id, created_at: later });

      expect(await findEmailRecipientForClick()).toEqual({ id, clicked_at: null });
    });

    it('prefers a clicked recipient over an unclicked recipient with a lower ID', async function () {
      const recipient = await knex('automated_email_recipients')
        .where('id', fixture.recipientId)
        .first();
      await knex('automated_email_recipients').insert({
        ...recipient,
        id: '000000000000000000000001',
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
    const setup = async () => {
      const trx = await knex.transaction();
      onTestFinished(async () => {
        await trx.rollback();
      });
      const automation = createAutomation();
      const member = createMember(ObjectId().toHexString());
      const run = createRun(automation.id, member.id);
      const source = createAction(automation.id);
      const target = createAction(automation.id);
      const revision = createRevision(target.id);
      await trx('automations').insert(automation);
      await trx('members').insert(member);
      await trx('automation_runs').insert(run);
      await trx('automation_actions').insert([source, target]);
      await trx('automation_action_revisions').insert(revision);
      await trx('automation_action_edges').insert({
        source_action_id: source.id,
        target_action_id: target.id,
      });
      return { trx, automation, run, source, target, revision };
    };

    it('returns the latest revision of the target action', async function () {
      const { trx, run, source, target } = await setup();
      const latest = { ...createRevision(target.id), created_at: later, wait_hours: 96 };
      await trx('automation_action_revisions').insert(latest);

      assert.deepEqual(await repository.findNextActionRevision(trx, source.id, run.id), {
        action_id: target.id,
        automation_action_revision_id: latest.id,
        type: 'wait',
        wait_hours: 96,
      });
    });

    it('returns an email action with no wait hours', async function () {
      const { trx, run, source, target, revision } = await setup();
      await trx('automation_actions').where('id', target.id).update({ type: 'send_email' });
      await trx('automation_action_revisions')
        .where('id', revision.id)
        .update({ wait_hours: null });

      assert.deepEqual(await repository.findNextActionRevision(trx, source.id, run.id), {
        action_id: target.id,
        automation_action_revision_id: revision.id,
        type: 'send_email',
        wait_hours: null,
      });
    });

    it.each(['inactive', 'archived'])('returns null for an %s automation', async function (status) {
      const { trx, automation, run, source } = await setup();
      await trx('automations').where('id', automation.id).update({ status });
      assert.equal(await repository.findNextActionRevision(trx, source.id, run.id), null);
    });

    it('returns null for an action with no outgoing edge', async function () {
      const { trx, run, target } = await setup();
      assert.equal(await repository.findNextActionRevision(trx, target.id, run.id), null);
    });

    it('returns null for a deleted target action', async function () {
      const { trx, run, source, target } = await setup();
      await trx('automation_actions').where('id', target.id).update({ deleted_at: later });
      assert.equal(await repository.findNextActionRevision(trx, source.id, run.id), null);
    });
  });

  alphabeticalDescribe('findNextPendingReadyAt', function () {
    it('returns the earliest eligible time regardless of priority and skips finished steps', async function () {
      const { trx, repository, first, second } = await setupRunSteps();
      await trx('automation_run_steps')
        .where('id', second.id)
        .update({ ready_at: later, locked_by: 'old', locked_at: now });
      assert.deepEqual(await repository.findNextPendingReadyAt(trx, now), readyAt);
      assert.deepEqual(await repository.findNextPendingReadyAt(trx, later), later);
      await trx('automation_run_steps')
        .where('id', second.id)
        .update({ status: 'finished', locked_by: null, locked_at: null });
      assert.deepEqual(await repository.findNextPendingReadyAt(trx, later), readyAt);
    });
  });

  alphabeticalDescribe('findReadyStepIds', function () {
    it('reclaims stale locks in priority order and respects the batch limit', async function () {
      const { trx, repository, first, second, member, automation, action, revision } =
        await setupRunSteps();
      await trx('automation_run_steps')
        .where('id', first.id)
        .update({ locked_by: 'old', locked_at: now, step_attempts: 1 });
      assert.deepEqual(
        await repository.findReadyStepIds(trx, { limit: 1, now: readyAt, staleLockCutoff: now }),
        [second.id],
      );
      assert.deepEqual(
        await repository.findReadyStepIds(trx, { limit: 1, now: readyAt, staleLockCutoff: later }),
        [first.id],
      );
      const ids = await repository.findReadyStepIds(trx, {
        limit: 2,
        now: readyAt,
        staleLockCutoff: later,
      });
      await repository.lockReadySteps(trx, {
        candidateIds: ids,
        lockId: 'winner',
        now: readyAt,
        staleLockCutoff: later,
      });
      await repository.lockReadySteps(trx, {
        candidateIds: ids,
        lockId: 'loser',
        now: readyAt,
        staleLockCutoff: later,
      });
      assert.deepEqual(await repository.loadLockedSteps(trx, ids, 'loser'), []);
      expect(await repository.loadLockedSteps(trx, ids, 'winner')).toMatchObject([
        {
          id: first.id,
          type: 'wait',
          wait_hours: 1,
          ready_at: readyAt,
          priority: first.priority,
          automation_run_id: first.automation_run_id,
          member_id: member.id,
          member_email: member.email,
          automation_id: automation.id,
          automation_status: 'active',
          action_id: action.id,
          automation_action_revision_id: revision.id,
          step_attempts: 2,
        },
        { id: second.id, step_attempts: 1 },
      ]);
      assert.equal(await repository.findNextPendingReadyAt(trx, later), null);
    });
  });

  alphabeticalDescribe('findRunWithMember', function () {
    it('returns the current member, or null once the member is deleted', async function () {
      const { trx, repository, automation, member, run } = await setupRunSteps();
      await trx('members').where('id', member.id).update({ name: 'Current name' });
      await trx('automation_runs')
        .where('id', run.id)
        .update({ member_email: 'historical@example.com' });

      expect(await repository.findRunWithMember(trx, automation.id, run.id)).toStrictEqual({
        id: run.id,
        automation_id: automation.id,
        created_at: now,
        member: { id: member.id, name: 'Current name', email: member.email },
      });

      await trx('automation_run_steps').where('automation_run_id', run.id).delete();
      await trx('members').where('id', member.id).delete();
      expect(await repository.findRunWithMember(trx, automation.id, run.id)).toStrictEqual({
        id: run.id,
        automation_id: automation.id,
        created_at: now,
        member: null,
      });
    });

    it('scopes the run to its automation', async function () {
      const { trx, repository, automation, run } = await setupRunSteps();
      const other = createAutomation();
      await trx('automations').insert(other);

      expect(await repository.findRunWithMember(trx, other.id, run.id)).toBeNull();
      expect(
        await repository.findRunWithMember(trx, automation.id, ObjectId().toHexString()),
      ).toBeNull();
    });
  });

  alphabeticalDescribe('getActionLinks', function () {
    it('counts distinct clicking members per destination across revisions', async function () {
      const repository = createDatabaseAutomationsRepository2({ knex });
      const automation = createAutomation();
      const action = createAction(automation.id);
      const otherAction = createAction(automation.id);
      const actionWithoutLinks = createAction(automation.id);
      const firstRevision = createRevision(action.id);
      const laterRevision = { ...createRevision(action.id), created_at: later };
      const otherRevision = createRevision(otherAction.id);
      const alice = createMember(ObjectId().toHexString());
      const bob = createMember(ObjectId().toHexString());
      const carol = createMember(ObjectId().toHexString());
      const hash = (url: string) => createHash('sha256').update(url).digest();
      const redirect = (revisionId: string, to: string, toHash: Buffer | null = hash(to)) => ({
        id: ObjectId().toHexString(),
        from: `/r/${ObjectId().toHexString()}`,
        to,
        to_hash: toHash,
        automation_action_revision_id: revisionId,
        created_at: now,
      });
      const redirects = {
        alpha: redirect(firstRevision.id, 'https://example.com/alpha'),
        laterAlpha: redirect(laterRevision.id, 'https://example.com/alpha'),
        archive: redirect(
          laterRevision.id,
          '__GHOST_URL__/archive/',
          hash('https://site/archive/'),
        ),
        beta: redirect(laterRevision.id, 'https://example.com/beta'),
        betaAlias: redirect(
          firstRevision.id,
          'https://example.com/beta?ref',
          hash('https://example.com/beta'),
        ),
        zero: redirect(laterRevision.id, 'https://example.com/zero'),
        aaaZero: redirect(laterRevision.id, 'https://example.com/aaa-zero'),
        unhashed: redirect(laterRevision.id, 'https://example.com/unhashed', null),
        otherAction: redirect(otherRevision.id, 'https://example.com/alpha'),
      };
      const click = (member: { id: string }, redirectId: string) => ({
        id: ObjectId().toHexString(),
        member_id: member.id,
        redirect_id: redirectId,
        created_at: now,
      });
      const trx = await knex.transaction();
      onTestFinished(async () => {
        await trx.rollback();
      });
      await trx('automations').insert(automation);
      await trx('members').insert([alice, bob, carol]);
      await trx('automation_actions').insert([action, otherAction, actionWithoutLinks]);
      await trx('automation_action_revisions').insert([
        firstRevision,
        laterRevision,
        otherRevision,
      ]);
      await trx('redirects').insert(Object.values(redirects));
      await trx('members_click_events').insert([
        click(alice, redirects.alpha.id),
        click(alice, redirects.laterAlpha.id),
        click(bob, redirects.laterAlpha.id),
        click(alice, redirects.archive.id),
        click(bob, redirects.archive.id),
        click(carol, redirects.archive.id),
        click(carol, redirects.beta.id),
        click(alice, redirects.betaAlias.id),
        click(carol, redirects.unhashed.id),
        click(carol, redirects.otherAction.id),
      ]);

      expect(await repository.getActionLinks(trx, action.id)).toStrictEqual([
        { url: '__GHOST_URL__/archive/', clicked_count: 3 },
        { url: 'https://example.com/alpha', clicked_count: 2 },
        { url: 'https://example.com/beta', clicked_count: 2 },
        { url: 'https://example.com/aaa-zero', clicked_count: 0 },
        { url: 'https://example.com/zero', clicked_count: 0 },
      ]);
      expect(await repository.getActionLinks(trx, actionWithoutLinks.id)).toStrictEqual([]);
    });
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

  alphabeticalDescribe('getTriggerRulesForAutomations', function () {
    it('loads current tier rules and rejects malformed rules', async function () {
      const { trx, repository, automation } = await setupRunSteps();
      const tiers = [ObjectId().toHexString(), ObjectId().toHexString()];
      await trx('products').insert(
        tiers.map((id) => ({ id, name: id, slug: id, type: 'paid', created_at: now })),
      );
      await trx('automation_trigger_rules').insert(
        tiers.map((product_id) => ({
          id: ObjectId().toHexString(),
          automation_id: automation.id,
          created_at: now,
          trigger_type: 'paid_subscription_started',
          scope: 'specific_paid_tier',
          product_id,
        })),
      );
      const load = async () =>
        (await repository.getTriggerRulesForAutomations(trx, [automation.id]))
          .map((rule) => rule.product_id)
          .sort();
      assert.deepEqual(await repository.getTriggerRulesForAutomations(trx, []), []);
      assert.deepEqual(
        await repository.getTriggerRulesForAutomations(trx, [ObjectId().toHexString()]),
        [],
      );
      assert.deepEqual(await load(), tiers);
      const rules = () => trx('automation_trigger_rules').where('automation_id', automation.id);
      await rules().where('product_id', tiers[0]).delete();
      assert.deepEqual(await load(), [tiers[1]]);
      await rules().update({ product_id: null });
      await assert.rejects(load(), { name: 'ZodError' });
      await rules().update({ trigger_type: 'unsupported' });
      await assert.rejects(load(), { name: 'ZodError' });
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

        await repository.incrementEmailSentCount(knex, fixture.revisionIds[0]);

        const rows = await knex('automation_action_revisions')
          .whereIn('id', fixture.revisionIds)
          .select('id', 'email_sent_count');
        expect(rows.find((row) => row.id === fixture.revisionIds[0])?.email_sent_count).toBe(
          (count ?? 0) + 1,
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

  alphabeticalDescribe('insertEmailRecipient', function () {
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

      await repository.insertEmailRecipient(knex, recipient);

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
      const recipient = {
        ...createRecipientToInsert(),
        mailgun_message_id: null,
        member_name: null,
        track_clicks: false,
        track_opens: false,
      };

      await repository.insertEmailRecipient(knex, recipient);

      expect(await findRecipient(recipient.id)).toMatchObject({
        mailgun_message_id: null,
        member_name: null,
        track_clicks: 0,
        track_opens: 0,
      });
    });

    it('rolls back the sent count with a failed insert in the same transaction', async function () {
      const recipient = {
        ...createRecipientToInsert(),
        automation_run_step_id: ObjectId().toHexString(),
      };

      await expect(
        repository.withTransaction(async (trx) => {
          await repository.incrementEmailSentCount(trx, fixture.revisionIds[0]);
          await repository.insertEmailRecipient(trx, recipient);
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

  alphabeticalDescribe('loadActionEmailCounts', function () {
    it('sums revisions per requested action and normalizes null counts', async function () {
      const { trx, repository, automation, action, revision } = await setupRunSteps();
      const second = createAction(automation.id);
      const excluded = createAction(automation.id);
      await trx('automation_actions').insert([second, excluded]);
      await trx('automation_action_revisions').where('id', revision.id).update({
        email_sent_count: 3,
        email_opened_count: 1,
        email_clicked_count: 1,
      });
      await trx('automation_action_revisions').insert([
        {
          ...createRevision(action.id),
          created_at: later,
          email_sent_count: 8,
          email_opened_count: 5,
          email_clicked_count: 2,
        },
        {
          ...createRevision(second.id),
          email_sent_count: 4,
          email_opened_count: null,
          email_clicked_count: 2,
        },
        {
          ...createRevision(excluded.id),
          email_sent_count: 20,
          email_opened_count: 12,
          email_clicked_count: 9,
        },
      ]);

      await expect(repository.loadActionEmailCounts(trx, [second.id, action.id])).resolves.toEqual(
        new Map([
          [action.id, { email_sent_count: 11, email_opened_count: 6, email_clicked_count: 3 }],
          [second.id, { email_sent_count: 4, email_opened_count: 0, email_clicked_count: 2 }],
        ]),
      );
    });
  });

  alphabeticalDescribe('loadCurrentActions', function () {
    it('uses the latest revision by date and omits deleted actions', async function () {
      const { trx, repository, automation, action, revision } = await setupRunSteps();
      const deleted = { ...createAction(automation.id), deleted_at: later };
      const design = await trx<{ id: string }>('email_design_settings')
        .where('slug', 'default-automated-email')
        .first('id');
      assert(design);
      const emailData = {
        email_subject: 'Updated subject',
        email_lexical: '{"root":{"children":[]}}',
        email_design_setting_id: design.id,
      };
      await trx('automation_actions').insert(deleted);
      await trx('automation_actions').where('id', action.id).update({ type: 'send_email' });
      await trx('automation_action_revisions')
        .where('id', revision.id)
        .update({
          ...emailData,
          created_at: later,
          wait_hours: null,
        });
      await trx('automation_action_revisions').insert([
        {
          ...createRevision(action.id),
          ...emailData,
          wait_hours: null,
          email_subject: 'Old subject',
        },
        createRevision(deleted.id),
      ]);

      await expect(repository.loadCurrentActions(trx, automation.id)).resolves.toEqual([
        { id: action.id, type: 'send_email', ...emailData },
      ]);
    });

    it('rejects a current email revision without its design setting', async function () {
      const { trx, repository, automation, action, revision } = await setupRunSteps();
      await trx('automation_actions').where('id', action.id).update({ type: 'send_email' });
      await trx('automation_action_revisions').where('id', revision.id).update({
        wait_hours: null,
        email_subject: 'Welcome',
        email_lexical: '{"root":{"children":[]}}',
        email_design_setting_id: null,
      });

      await expect(repository.loadCurrentActions(trx, automation.id)).rejects.toMatchObject({
        errorType: 'InternalServerError',
        message: `Automation action "${action.id}" of type "send_email" is missing required revision field "email_design_setting_id".`,
      });
    });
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

  alphabeticalDescribe('loadLockedSteps', function () {
    it('loads email fields only for requested steps owned by the runner', async function () {
      const { trx, repository, run, action, revision, first, second } = await setupRunSteps();
      await trx('automation_actions').where('id', action.id).update({ type: 'send_email' });
      await trx('automation_action_revisions').where('id', revision.id).update({
        wait_hours: null,
        email_subject: 'Welcome',
        email_lexical: '{}',
      });
      await trx('automation_run_steps')
        .where('automation_run_id', run.id)
        .update({ locked_by: 'runner', locked_at: now });
      expect(await repository.loadLockedSteps(trx, [first.id], 'runner')).toMatchObject([
        {
          id: first.id,
          type: 'send_email',
          email_subject: 'Welcome',
          email_lexical: '{}',
          email_design_setting_id: null,
        },
      ]);
      assert.deepEqual(await repository.loadLockedSteps(trx, [second.id], 'other'), []);
    });
  });

  alphabeticalDescribe('loadRecordedRunSteps', function () {
    const setupHistory = async () => {
      const setup = await setupRunSteps();
      const { trx, automation, member, run, first } = setup;
      const emailAction = { ...createAction(automation.id), type: 'send_email' };
      const emailRevision = {
        ...createRevision(emailAction.id),
        wait_hours: null,
        email_subject: 'Recorded subject',
        email_lexical: '',
      };
      const editedRevision = {
        ...createRevision(emailAction.id),
        created_at: later,
        wait_hours: null,
        email_subject: 'Edited subject',
        email_lexical: '{"edited":true}',
      };
      const emailStep = {
        ...createRunStep(run.id, emailRevision.id),
        id: '000000000000000000000001',
        created_at: later,
        ready_at: createdAt,
      };
      await trx('automation_actions').insert(emailAction);
      await trx('automation_action_revisions').insert([emailRevision, editedRevision]);
      await trx('automation_run_steps').insert(emailStep);
      await trx('automation_run_steps')
        .where('id', first.id)
        .update({ status: 'finished', started_at: readyAt, finished_at: readyAt });
      await trx('automation_actions').where('id', emailAction.id).update({ deleted_at: later });
      const addRecipient = (
        stepId: string,
        revisionId: string,
        sentAt: Date,
        deliveredAt: Date | null,
      ) =>
        trx('automated_email_recipients').insert({
          id: ObjectId().toHexString(),
          automation_action_revision_id: revisionId,
          automation_run_step_id: stepId,
          member_id: member.id,
          member_uuid: member.uuid,
          member_email: 'private-recipient@example.com',
          created_at: sentAt,
          delivered_at: deliveredAt,
        });
      return {
        ...setup,
        emailAction,
        emailRevision,
        editedRevision,
        emailStep,
        addRecipient,
      };
    };

    it('loads recorded revisions, including deleted actions, oldest first', async function () {
      const {
        trx,
        repository,
        automation,
        run,
        action,
        revision,
        first,
        second,
        emailAction,
        emailRevision,
        emailStep,
      } = await setupHistory();
      const [firstId, secondId] = [first.id, second.id].toSorted();
      const otherRun = createRun(automation.id, run.member_id);
      await trx('automation_action_revisions').where('id', revision.id).update({ wait_hours: 0 });
      await trx('automation_runs').insert(otherRun);
      await trx('automation_run_steps').insert(createRunStep(otherRun.id, revision.id));

      const steps = await repository.loadRecordedRunSteps(trx, automation.id, run.id);

      expect(steps.map((step) => step.id)).toStrictEqual([firstId, secondId, emailStep.id]);
      expect(steps.find((step) => step.id === first.id)).toStrictEqual({
        id: first.id,
        automation_action_revision_id: revision.id,
        created_at: createdAt,
        updated_at: updatedAt,
        ready_at: readyAt,
        started_at: readyAt,
        finished_at: readyAt,
        email_sent_at: null,
        email_delivered_at: null,
        status: 'finished',
        action_id: action.id,
        action_type: 'wait',
        wait_hours: 0,
      });
      expect(steps[2]).toStrictEqual({
        id: emailStep.id,
        automation_action_revision_id: emailRevision.id,
        created_at: later,
        updated_at: updatedAt,
        ready_at: createdAt,
        started_at: null,
        finished_at: null,
        email_sent_at: null,
        email_delivered_at: null,
        status: 'pending',
        action_id: emailAction.id,
        action_type: 'send_email',
        email_subject: 'Recorded subject',
        email_lexical: '',
      });
    });

    it('reads the earliest send and delivery for the step and its revision', async function () {
      const {
        trx,
        repository,
        automation,
        run,
        first,
        emailRevision,
        editedRevision,
        emailStep,
        addRecipient,
      } = await setupHistory();
      const at = (minute: number) => new Date(Date.UTC(2026, 0, 5, 0, minute));
      await addRecipient(emailStep.id, emailRevision.id, at(3), at(4));
      await addRecipient(emailStep.id, emailRevision.id, at(2), null);
      await addRecipient(emailStep.id, emailRevision.id, at(5), at(6));
      await addRecipient(emailStep.id, editedRevision.id, at(0), at(0));
      await addRecipient(first.id, emailRevision.id, at(1), at(1));

      const steps = await repository.loadRecordedRunSteps(trx, automation.id, run.id);
      const email = steps.find((step) => step.id === emailStep.id);

      expect(email).toMatchObject({ email_sent_at: at(2), email_delivered_at: at(4) });
      expect(steps.find((step) => step.id === first.id)).toMatchObject({
        email_sent_at: null,
        email_delivered_at: null,
      });
      expect(JSON.stringify(steps)).not.toContain('private-recipient');
    });

    it('returns no steps for a run without recorded steps', async function () {
      const { trx, repository, automation, run } = await setupRunSteps();
      await trx('automation_run_steps').where('automation_run_id', run.id).delete();

      expect(await repository.loadRecordedRunSteps(trx, automation.id, run.id)).toStrictEqual([]);
    });

    it.each(['wait_hours', 'email_subject', 'email_lexical'])(
      'names missing %s',
      async function (field) {
        const { trx, repository, automation, run, action, revision, emailAction, emailRevision } =
          await setupHistory();
        const isWait = field === 'wait_hours';
        await trx('automation_action_revisions')
          .where('id', isWait ? revision.id : emailRevision.id)
          .update({ [field]: null });

        await expect(
          repository.loadRecordedRunSteps(trx, automation.id, run.id),
        ).rejects.toMatchObject({
          errorType: 'InternalServerError',
          message: `Automation action "${isWait ? action.id : emailAction.id}" of type "${isWait ? 'wait' : 'send_email'}" is missing required revision field "${field}".`,
        });
      },
    );

    it.each<[string, 'foreign' | 'status' | 'unfinished' | 'type']>([
      ['revision content from another automation', 'foreign'],
      ['an unknown step status even when a revision field is missing', 'status'],
      ['a terminal step without a completion time', 'unfinished'],
      ['an unknown action type', 'type'],
    ])('rejects %s', async function (_, problem) {
      const { trx, repository, automation, run, action, revision, first } = await setupRunSteps();
      switch (problem) {
        case 'foreign': {
          const other = createAutomation();
          const foreignAction = createAction(other.id);
          const foreignRevision = createRevision(foreignAction.id);
          await trx('automations').insert(other);
          await trx('automation_actions').insert(foreignAction);
          await trx('automation_action_revisions').insert(foreignRevision);
          await trx('automation_run_steps')
            .where('id', first.id)
            .update({ automation_action_revision_id: foreignRevision.id });
          break;
        }
        case 'status':
          await trx('automation_action_revisions')
            .where('id', revision.id)
            .update({ wait_hours: null });
          await trx('automation_run_steps')
            .where('id', first.id)
            .update({ status: 'unknown status', finished_at: now });
          break;
        case 'unfinished':
          await trx('automation_run_steps').where('id', first.id).update({ status: 'finished' });
          break;
        case 'type':
          await trx('automation_actions').where('id', action.id).update({ type: 'future action' });
          break;
        default: {
          const _exhaustive: never = problem;
          throw new Error(`Unexpected run history fixture: ${_exhaustive}`);
        }
      }

      await expect(
        repository.loadRecordedRunSteps(trx, automation.id, run.id),
      ).rejects.toMatchObject({
        errorType: 'InternalServerError',
        message: 'Invalid automation run history.',
      });
    });
  });

  alphabeticalDescribe('loadTriggerRuleDefinitions', function () {
    it('orders definitions by product ID, then direction', async function () {
      const { trx, repository, automation } = await setupRunSteps();
      const lowTier = ObjectId().toHexString();
      const highTier = ObjectId().toHexString();
      await trx('products').insert(
        [highTier, lowTier].map((id) => ({
          id,
          name: id,
          slug: id,
          type: 'paid',
          created_at: now,
        })),
      );
      const rule = { trigger_type: 'paid_subscription_changed' };
      const highFrom = {
        ...rule,
        scope: 'specific_paid_tier',
        product_id: highTier,
        direction: 'from',
      };
      const lowTo = { ...rule, scope: 'specific_paid_tier', product_id: lowTier, direction: 'to' };
      const freeTo = { ...rule, scope: 'free', product_id: null, direction: 'to' };
      const anyPaidFrom = { ...rule, scope: 'any_paid_tier', product_id: null, direction: 'from' };
      await trx('automation_trigger_rules').insert(
        [highFrom, freeTo, lowTo, anyPaidFrom].map((definition) => ({
          ...definition,
          id: ObjectId().toHexString(),
          automation_id: automation.id,
          created_at: now,
        })),
      );

      await expect(repository.loadTriggerRuleDefinitions(trx, automation.id)).resolves.toEqual([
        anyPaidFrom,
        freeTo,
        lowTo,
        highFrom,
      ]);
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

  alphabeticalDescribe('lockReadySteps', function () {
    it('returns each step to only one concurrent runner', async function () {
      const { trx, repository, automation, member, run, action, first, second } =
        await setupRunSteps();
      // Both transactions need to see the same candidates.
      await trx.commit();
      onTestFinished(async () => {
        await knex('automation_run_steps').where('automation_run_id', run.id).delete();
        await knex('automation_runs').where('id', run.id).delete();
        await knex('automation_action_revisions').where('action_id', action.id).delete();
        await knex('automation_actions').where('id', action.id).delete();
        await knex('automations').where('id', automation.id).delete();
        await knex('members').where('id', member.id).delete();
      });
      const ids = [first.id, second.id];
      const claim = (owner: string) =>
        repository.withTransaction(async (connection) => {
          await repository.lockReadySteps(connection, {
            candidateIds: ids,
            lockId: owner,
            now: readyAt,
            staleLockCutoff: now,
          });
          return await repository.loadLockedSteps(connection, ids, owner);
        });
      const batches = await Promise.all([claim('one'), claim('two')]);
      assert.deepEqual(
        batches
          .flat()
          .map((step) => step.id)
          .sort(),
        ids.sort(),
      );
    });

    it('skips candidates rescheduled after selection', async function () {
      const { trx, repository, first, second } = await setupRunSteps();
      const ids = [first.id, second.id];
      const future = new Date(readyAt.getTime() + 60000);
      await trx('automation_run_steps').where('id', second.id).update({ ready_at: future });
      await repository.lockReadySteps(trx, {
        candidateIds: ids,
        lockId: 'runner',
        now: readyAt,
        staleLockCutoff: now,
      });
      const rows = await trx('automation_run_steps')
        .whereIn('id', ids)
        .orderBy('priority')
        .select('id', 'locked_by', 'step_attempts');
      assert.deepEqual(rows, [
        { id: first.id, locked_by: 'runner', step_attempts: 1 },
        { id: second.id, locked_by: null, step_attempts: 0 },
      ]);
    });
  });

  alphabeticalDescribe('probeMemberSearch', function () {
    it('finds literal matches and hydrates current members from the supplied transaction', async function () {
      const { trx, repository, automation, member, run } = await setupRunSteps();
      const name = 'Ada_100%';
      await trx('members').where('id', member.id).update({ name });
      const nearMatch = { ...createMember(ObjectId().toHexString()), name: 'AdaX100Y' };
      const otherRun = createRun(automation.id, nearMatch.id);
      await trx('members').insert(nearMatch);
      await trx('automation_runs').insert(otherRun);

      expect(await repository.probeMemberSearch(trx, automation.id, '_100%')).toEqual([run.id]);
      expect(await repository.probeMemberSearch(trx, automation.id, 'no match')).toEqual([]);
      expect(
        await repository.getRunMembers(trx, automation.id, [run.id, otherRun.id], '_100%'),
      ).toEqual(new Map([[run.id, { id: member.id, name, email: member.email }]]));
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

  alphabeticalDescribe('updateLockedRunStep', function () {
    const repository = createDatabaseAutomationsRepository2({ knex });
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

    it('marks only this locked step terminal, clearing its lock and keeping its start and ready times', async function () {
      const otherBefore = await getStep(otherStepId);

      await expect(
        repository.updateLockedRunStep(knex, step, {
          status: 'member unsubscribed',
          finished_at: changedAt,
          updated_at: changedAt,
        }),
      ).resolves.toBe(true);

      expect(await getStep(step.id)).toEqual({
        status: 'member unsubscribed',
        locked_by: null,
        locked_at: null,
        started_at: startedAt,
        finished_at: changedAt,
        ready_at: readyAt,
        updated_at: changedAt,
        step_attempts: 1,
      });
      expect(await getStep(otherStepId)).toEqual(otherBefore);
    });

    it.each([
      { name: 'retry', changes: {}, expectedStepAttempts: 1 },
      { name: 'deferral', changes: { step_attempts: 0 }, expectedStepAttempts: 0 },
    ])(
      'returns a locked step to the queue on $name',
      async function ({ changes, expectedStepAttempts }) {
        await expect(
          repository.updateLockedRunStep(knex, step, {
            status: 'pending',
            started_at: null,
            finished_at: null,
            ready_at: retryAt,
            updated_at: changedAt,
            ...changes,
          }),
        ).resolves.toBe(true);

        expect(await getStep(step.id)).toEqual({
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
      await knex('automation_run_steps').where('id', step.id).update(takenOver);
      const before = await getStep(step.id);

      await expect(
        repository.updateLockedRunStep(knex, step, {
          status: 'pending',
          started_at: null,
          finished_at: null,
          ready_at: retryAt,
          updated_at: changedAt,
          step_attempts: 0,
        }),
      ).resolves.toBe(false);
      await expect(
        repository.updateLockedRunStep(knex, step, {
          status: 'failed',
          finished_at: changedAt,
          updated_at: changedAt,
        }),
      ).resolves.toBe(false);

      expect(await getStep(step.id)).toEqual(before);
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

  describe('public click tracking', function () {
    const fixture = useEmailClickFixture();

    it('rolls back the click timestamp and count with the caller transaction', async function () {
      const revisionId = fixture.revisionIds[0];
      const readCount = (connection: Knex) =>
        connection('automation_action_revisions')
          .where('id', revisionId)
          .first('email_clicked_count');
      const originalCount = await readCount(knex);
      const trx = await knex.transaction();
      try {
        await trackEmailClicked(
          {
            automationActionRevisionId: revisionId,
            automationRunStepId: fixture.stepId,
            memberId: fixture.memberId,
            clickedAt: later,
          },
          { transacting: trx },
        );

        expect(await fixture.findEmailRecipientForClick(trx)).toEqual({
          id: fixture.recipientId,
          clicked_at: later,
        });
        expect(await readCount(trx)).toEqual({ email_clicked_count: 1 });
      } finally {
        await trx.rollback();
      }

      expect(await fixture.findEmailRecipientForClick()).toEqual({
        id: fixture.recipientId,
        clicked_at: null,
      });
      expect(await readCount(knex)).toEqual(originalCount);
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

describe('automations API with MySQL', function () {
  const knex: Knex = testUtils.knex;

  const selectedTierIds = [ObjectId().toHexString(), ObjectId().toHexString()];

  const createApi = () =>
    createAutomationsApi2({
      repository: createDatabaseAutomationsRepository2({ knex }),
      enforceActivationLimit: async () => {},
      fakeWaitHoursMultiplier: null,
      getActivationLimit: () => null,
      getSiteId: () => 'site-a',
      getTinybirdClient: () => null,
      graphDependencies: {
        defaultEmailDesignSlug: 'default',
        formatEmailLexical: (lexical) => lexical,
      },
      labs: { isSet: () => true },
      domainEvents: { dispatch: () => {} },
      urlUtils,
      validateEmailLexical: async () => true,
    });

  async function insertAutomation({
    id = ObjectId().toHexString(),
    slug = null,
    triggerTierScope = 'selected_paid',
    triggerTierIds = [],
  }: {
    id?: string;
    slug?: string | null;
    triggerTierScope?: 'free' | 'all_paid' | 'selected_paid';
    triggerTierIds?: string[];
  } = {}): Promise<string> {
    const actionId = ObjectId().toHexString();
    const now = toDatabaseDate(new Date());
    await knex('automations').insert({
      id,
      slug,
      name: `Test automation ${id}`,
      status: 'active',
      created_at: now,
      updated_at: now,
    });
    let definitions: { trigger_type: string; scope: string | null; product_id: string | null }[];
    switch (triggerTierScope) {
      case 'free':
        definitions = [{ trigger_type: 'free_signup', scope: null, product_id: null }];
        break;
      case 'all_paid':
        definitions = [
          { trigger_type: 'paid_subscription_started', scope: 'any_paid_tier', product_id: null },
        ];
        break;
      case 'selected_paid':
        definitions = [...new Set(triggerTierIds)].map((product_id) => ({
          trigger_type: 'paid_subscription_started',
          scope: 'specific_paid_tier',
          product_id,
        }));
        break;
      default:
        throw new Error(`Unexpected trigger tier scope: ${triggerTierScope satisfies never}`);
    }
    const rules = definitions.map((definition) => ({
      ...definition,
      id: ObjectId().toHexString(),
      automation_id: id,
      created_at: fromDatabaseDate(now),
      direction: null,
    }));
    if (rules.length > 0) {
      await knex('automation_trigger_rules').insert(rules);
    }
    await knex('automation_actions').insert({
      id: actionId,
      automation_id: id,
      type: 'wait',
      created_at: now,
      updated_at: now,
    });
    await knex('automation_action_revisions').insert({
      id: ObjectId().toHexString(),
      action_id: actionId,
      wait_hours: 1,
      created_at: now,
    });
    return id;
  }

  beforeAll(async function () {
    await dbUtils.reset({ truncate: true });
    await testUtils.setup('default')();
    await knex('products').insert(
      selectedTierIds.map((id, index) => ({
        id,
        name: index === 0 ? 'Silver' : 'Gold',
        slug: id,
        type: 'paid',
        created_at: toDatabaseDate(new Date()),
      })),
    );
  });

  async function insertMember(memberId: string): Promise<string> {
    const memberEmail = `${memberId}@example.com`;
    const now = toDatabaseDate(new Date());
    await knex('members').insert({
      id: memberId,
      uuid: randomUUID(),
      transient_id: randomUUID(),
      email: memberEmail,
      status: 'free',
      created_at: now,
      updated_at: now,
    });
    return memberEmail;
  }

  describe('browse', function () {
    it('commits welcome conversion even when the subsequent list read fails', async function () {
      const welcomeId = ObjectId().toHexString();
      const invalidId = ObjectId().toHexString();
      const now = toDatabaseDate(new Date());
      const design = await knex<{ id: string }>('email_design_settings').first('id');
      assert(design);
      const freeDefault = () =>
        knex<{ id: string }>('automations')
          .where('slug', MEMBER_WELCOME_EMAIL_SLUGS.free)
          .first('id');
      const existingFree = await freeDefault();
      onTestFinished(async () => {
        const automationIds = [welcomeId, invalidId];
        if (!existingFree) {
          const createdFree = await freeDefault();
          if (createdFree) {
            automationIds.push(createdFree.id);
          }
        }
        await knex('automation_action_revisions')
          .whereIn(
            'action_id',
            knex('automation_actions').select('id').whereIn('automation_id', automationIds),
          )
          .delete();
        await knex('automation_actions').whereIn('automation_id', automationIds).delete();
        await knex('automations').whereIn('id', automationIds).delete();
      });
      await knex('automations').insert([
        {
          id: welcomeId,
          slug: MEMBER_WELCOME_EMAIL_SLUGS.paid,
          name: 'Legacy paid welcome flow',
          status: 'inactive',
          created_at: now,
          updated_at: now,
        },
        {
          id: invalidId,
          slug: null,
          name: 'Invalid automation timestamp',
          status: 'inactive',
          created_at: now,
          updated_at: null,
        },
      ]);
      await knex('automation_trigger_rules').insert({
        id: ObjectId().toHexString(),
        automation_id: welcomeId,
        trigger_type: 'paid_subscription_started',
        scope: 'any_paid_tier',
        created_at: now,
      });
      await knex('welcome_email_automated_emails').insert({
        id: ObjectId().toHexString(),
        welcome_email_automation_id: welcomeId,
        delay_days: 0,
        subject: 'Welcome, paid member',
        lexical: null,
        email_design_setting_id: design.id,
        created_at: now,
      });

      await assert.rejects(browse(), { message: 'Invalid automation rows.' });

      const converted = await createApi().read(welcomeId);
      assert.equal(converted.actions.length, 1);
      const action = converted.actions[0];
      assert(action?.type === 'send_email');
      assert.equal(action.data.email_subject, 'Welcome, paid member');
      assert.equal(action.data.email_lexical, '');
      assert.equal(action.data.email_design_setting_id, design.id);
    });
  });

  describe('add', function () {
    it('saves a new active automation with actions and edges', async function () {
      const firstId = ObjectId().toHexString();
      const secondId = ObjectId().toHexString();
      const data: Parameters<typeof add>[0] = {
        status: 'active',
        actions: [
          { id: firstId, type: 'wait', data: { wait_hours: 1 } },
          { id: secondId, type: 'wait', data: { wait_hours: 2 } },
        ],
        edges: [{ source_action_id: firstId, target_action_id: secondId }],
        name: `Creation test ${ObjectId().toHexString()}`,
        description: 'Test description',
        trigger_rules: [
          { trigger_type: 'free_signup', scope: null, product_id: null, direction: null },
        ],
      };
      const automation = await add(data);

      try {
        assert(ObjectId.isValid(automation.id));
        assert.deepEqual(automation, {
          id: automation.id,
          slug: null,
          ...data,
          created_at: automation.created_at,
          updated_at: automation.updated_at,
        });
        assert.deepEqual(await createApi().read(automation.id), automation);
        const row = await knex('automations').where('id', automation.id).first();
        assert(row);
        assert(row.created_at);
        assert.deepEqual(row.updated_at, row.created_at);
      } finally {
        const actionIds = data.actions.map((action) => action.id);
        await knex('automation_action_edges').whereIn('source_action_id', actionIds).del();
        await knex('automation_action_revisions').whereIn('action_id', actionIds).del();
        await knex('automation_actions').whereIn('id', actionIds).del();
        await knex('automations').where('id', automation.id).del();
      }
    });

    it('rolls back the automation, trigger and actions when a graph revision cannot be inserted', async function () {
      const labelId = ObjectId().toHexString();
      await knex('labels').insert({
        id: labelId,
        name: `Creation test ${labelId}`,
        slug: `creation-test-${labelId}`,
        created_at: toDatabaseDate(new Date()),
      });
      onTestFinished(async () => {
        await knex('labels').where('id', labelId).delete();
      });

      const actionId = ObjectId().toHexString();
      const name = `Creation test ${actionId}`;
      await assert.rejects(
        add({
          name,
          description: '',
          status: 'active',
          trigger_rules: [
            {
              trigger_type: 'label_added',
              label_id: labelId,
              scope: null,
              product_id: null,
              direction: null,
            },
          ],
          actions: [
            {
              id: actionId,
              type: 'send_email',
              data: {
                email_subject: 'Welcome',
                email_lexical: NON_EMPTY_EMAIL_LEXICAL,
                email_design_setting_id: ObjectId().toHexString(),
              },
            },
          ],
          edges: [],
        }),
        { code: 'ER_NO_REFERENCED_ROW_2', message: /automation_action_revisions/ },
      );
      assert.equal(await knex('automations').where({ name }).first(), undefined);
      assert.equal(
        await knex('automation_trigger_rules').where('label_id', labelId).first(),
        undefined,
      );
      assert.equal(await knex('automation_actions').where('id', actionId).first(), undefined);
    });
  });

  describe('notify', function () {
    const automationId = ObjectId().toHexString();

    beforeAll(async function () {
      await insertAutomation({
        id: automationId,
        slug: MEMBER_WELCOME_EMAIL_SLUGS.free,
        triggerTierScope: 'free',
      });
    });

    it('excludes paid members whose tier is not selected', async function () {
      const selectedAutomationId = await insertAutomation({ triggerTierIds: selectedTierIds });
      const api = createApi();
      const memberId = ObjectId().toHexString();
      await insertMember(memberId);
      await api.notify({
        eventName: 'membership_started',
        source: 'member' as const,
        memberId,
        memberStatus: 'paid',
        previousMemberStatus: null,
        memberTierIds: [ObjectId().toHexString()],
      });
      const runs = await knex('automation_runs').where({
        automation_id: selectedAutomationId,
        member_id: memberId,
      });
      assert.equal(runs.length, 0);
    });

    it('creates one run and step when two distinct selected tiers match', async function () {
      const selectedAutomationId = await insertAutomation({ triggerTierIds: selectedTierIds });
      const api = createApi();
      const memberId = ObjectId().toHexString();
      await insertMember(memberId);
      await api.notify({
        eventName: 'membership_started',
        source: 'member' as const,
        memberId,
        memberStatus: 'paid',
        previousMemberStatus: null,
        memberTierIds: selectedTierIds,
      });
      const runs = await knex('automation_runs').where({
        automation_id: selectedAutomationId,
        member_id: memberId,
      });
      assert.equal(runs.length, 1);
      const steps = await knex('automation_run_steps').where({ automation_run_id: runs[0]?.id });
      assert.equal(steps.length, 1);
    });

    it('only triggers automations once per automation+member, even with race conditions', async function () {
      const memberId = ObjectId().toHexString();
      await insertMember(memberId);

      {
        const memberLockTxn = await knex.transaction();
        await memberLockTxn('members').where('id', memberId).forUpdate().first('id');

        const bothMemberLocksRequested = Promise.withResolvers<void>();
        const timeout = setTimeout(
          () =>
            bothMemberLocksRequested.reject(new Error('Notifications did not reach member lock')),
          10_000,
        );
        let memberLockCount = 0;
        const onKnexQuery = (query: { sql: string }) => {
          if (!query.sql.includes('from `members`') || !query.sql.includes('for update')) {
            return;
          }
          memberLockCount += 1;
          if (memberLockCount === 2) {
            bothMemberLocksRequested.resolve();
          }
        };
        knex.on('query', onKnexQuery);

        const api = createApi();
        const event = {
          eventName: 'membership_started' as const,
          source: 'member' as const,
          memberId,
          memberStatus: 'free' as const,
          previousMemberStatus: null,
          memberTierIds: [],
        };
        const notifications = Promise.all([api.notify(event), api.notify(event)]);
        notifications.catch(bothMemberLocksRequested.reject);

        try {
          await bothMemberLocksRequested.promise;
        } finally {
          clearTimeout(timeout);
          knex.removeListener('query', onKnexQuery);
          await memberLockTxn.rollback();
          await notifications;
        }
      }

      const runs = await knex('automation_runs').where({
        automation_id: automationId,
        member_id: memberId,
      });
      assert.equal(runs.length, 1);
      const steps = await knex('automation_run_steps').where('automation_run_id', runs[0].id);
      assert.equal(steps.length, 1);
    });

    it('enrolls different members concurrently without deadlocking', async function () {
      const memberIds = [ObjectId().toHexString(), ObjectId().toHexString()];
      await Promise.all(memberIds.map(insertMember));
      const api = createApi();

      const automationLockTxn = await knex.transaction();
      await automationLockTxn('automations').where('id', automationId).forUpdate().first('id');

      const bothRunLookupsFinished = Promise.withResolvers<void>();
      const timeout = setTimeout(
        () => bothRunLookupsFinished.reject(new Error('Notifications did not reach run lookup')),
        10_000,
      );
      let runLookupCount = 0;
      const onKnexQueryResponse = (_response: unknown, query: { sql: string }) => {
        if (!query.sql.includes('from `automation_runs`')) {
          return;
        }
        runLookupCount += 1;
        if (runLookupCount === 2) {
          bothRunLookupsFinished.resolve();
        }
      };
      knex.on('query-response', onKnexQueryResponse);

      const notifications = memberIds.map((memberId) =>
        api.notify({
          eventName: 'membership_started',
          source: 'member' as const,
          memberId,
          memberStatus: 'free',
          previousMemberStatus: null,
          memberTierIds: [],
        }),
      );
      const notificationResults = Promise.allSettled(notifications);

      try {
        await bothRunLookupsFinished.promise;
      } finally {
        clearTimeout(timeout);
        knex.removeListener('query-response', onKnexQueryResponse);
        await automationLockTxn.rollback();
        await notificationResults;
      }

      for (const result of await notificationResults) {
        if (result.status === 'rejected') {
          throw result.reason;
        }
      }

      const runs = await knex('automation_runs')
        .where('automation_id', automationId)
        .whereIn('member_id', memberIds);
      assert.equal(runs.length, 2);
    });
  });
});
