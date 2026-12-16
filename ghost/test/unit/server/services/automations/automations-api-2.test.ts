import errors from '@tryghost/errors';
import logging from '@tryghost/logging';
import ObjectId from 'bson-objectid';
import assert from 'node:assert/strict';
import { noop } from 'lodash';
import { onTestFinished } from 'vitest';
import { replaceAutomationGraph } from '../../../../../core/server/services/automations/automation-graph';
import { createAutomationsApi2 } from '../../../../../core/server/services/automations/automations-api-2';
import { edit } from '../../../../../core/server/services/automations/automations-api';
import type { AutomationRunHistory } from '../../../../../core/server/services/automations/automations-types';
import type {
  ActionRevisionToInsert,
  AutomationRow,
  AutomationsRepository2,
  AutomatedEmailRecipientTrackingData,
  RecordedRunStep,
  RunStepToInsert,
  RunToInsert,
} from '../../../../../core/server/services/automations/automations-repository-2';
import { StartAutomationsPollEvent } from '../../../../../core/server/services/automations/events/start-automations-poll-event';
import type { AddAutomationData } from '../../../../../core/server/services/automations/automations-schemas';
import {
  createTestAutomationsRepository2,
  fakeConnection,
  type TestAutomationsRepositoryConnection,
} from './test-automations-repository-2';
import { alphabeticalDescribe } from '../../../../utils/alphabetical-describe';
import {
  EMPTY_EMAIL_LEXICAL,
  NON_EMPTY_EMAIL_LEXICAL,
} from '../../../../utils/automations-fixtures';

type Repository = AutomationsRepository2<TestAutomationsRepositoryConnection>;

describe('automations API', function () {
  describe('graph replacement', function () {
    const id = ObjectId().toHexString();
    const automationId = ObjectId().toHexString();
    const graphDependencies = {
      defaultEmailDesignSlug: 'test-default-design',
      formatEmailLexical: (lexical: string) => lexical,
    };
    const wait: AddAutomationData['actions'][number] = {
      id,
      type: 'wait',
      data: { wait_hours: 5 },
    };
    const email: AddAutomationData['actions'][number] = {
      id,
      type: 'send_email',
      data: {
        email_subject: 'Welcome',
        email_lexical: '[]',
        email_design_setting_id: graphDependencies.defaultEmailDesignSlug,
      },
    };

    it.each([
      { undeleted: [], property: 'actions.id', message: /already exists and cannot be inserted/ },
      {
        undeleted: [{ id, type: email.type }],
        property: 'actions.type',
        message: /already exists with a different type/,
      },
    ])('rejects a conflict on $property', async function ({ undeleted, property, message }) {
      const repository = createTestAutomationsRepository2({
        loadUndeletedActions: () => undeleted,
        loadExistingActionIds: () => [id],
        loadLatestActionRevisions: () => [],
      });

      await assert.rejects(
        replaceAutomationGraph(repository, graphDependencies, fakeConnection, automationId, {
          actions: [wait],
          edges: [],
        }),
        { errorType: 'ValidationError', property, message },
      );
    });

    it('fails when an email requests the missing default design', async function () {
      const repository = createTestAutomationsRepository2({
        loadUndeletedActions: () => [],
        findEmailDesignSettingIdBySlug: () => null,
      });

      await assert.rejects(
        replaceAutomationGraph(repository, graphDependencies, fakeConnection, automationId, {
          actions: [email],
          edges: [],
        }),
        { message: 'Default automated email design setting not found.' },
      );
    });

    it('preserves an explicit email design ID without resolving the default', async function () {
      const explicitDesignId = ObjectId().toHexString();
      const inserted: ActionRevisionToInsert[] = [];
      const repository = createTestAutomationsRepository2({
        loadUndeletedActions: () => [],
        loadExistingActionIds: () => [],
        loadLatestActionRevisions: () => [],
        insertActions: noop,
        insertActionRevisions: (_, rows) => {
          inserted.push(...rows);
        },
        softDeleteActions: noop,
        deleteAutomationEdges: noop,
        insertActionEdges: noop,
      });

      await replaceAutomationGraph(repository, graphDependencies, fakeConnection, automationId, {
        actions: [{ ...email, data: { ...email.data, email_design_setting_id: explicitDesignId } }],
        edges: [],
      });

      expect(inserted).toMatchObject([
        { action_id: id, email_design_setting_id: explicitDesignId },
      ]);
    });

    it('places a changed wait revision after one saved in the same database second', async function () {
      vi.useFakeTimers({ toFake: ['Date'] });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      vi.setSystemTime(new Date('2026-10-14T03:04:05.987Z'));
      const inserted: ActionRevisionToInsert[] = [];
      const repository = createTestAutomationsRepository2({
        loadUndeletedActions: () => [{ id, type: wait.type }],
        loadExistingActionIds: () => [id],
        loadLatestActionRevisions: () => [
          {
            action_id: id,
            created_at: new Date('2026-10-14T03:04:05Z'),
            wait_hours: 18,
            email_subject: null,
            email_lexical: null,
            email_design_setting_id: null,
          },
        ],
        insertActions: noop,
        insertActionRevisions: (_, rows) => {
          inserted.push(...rows);
        },
        softDeleteActions: noop,
        deleteAutomationEdges: noop,
        insertActionEdges: noop,
      });

      await replaceAutomationGraph(repository, graphDependencies, fakeConnection, automationId, {
        actions: [wait],
        edges: [],
      });

      expect(inserted).toMatchObject([
        { action_id: id, wait_hours: 5, created_at: '2026-10-14 03:04:06' },
      ]);
    });
  });

  const createTestDomainEvents = () => ({
    dispatch: () => {
      throw new Error('domainEvents.dispatch should not be called');
    },
  });
  const createFakeLabs = (isAutomationsEnabled: boolean, isLeadMagnetsEnabled = true) => ({
    isSet: (flag: 'automations' | 'automationsLeadMagnets') =>
      flag === 'automations' ? isAutomationsEnabled : isLeadMagnetsEnabled,
  });
  const createApi = (
    overrides: Partial<
      Parameters<typeof createAutomationsApi2<TestAutomationsRepositoryConnection>>[0]
    > = {},
  ) =>
    createAutomationsApi2({
      domainEvents: createTestDomainEvents(),
      enforceActivationLimit: async () => {},
      fakeWaitHoursMultiplier: null,
      getActivationLimit: () => null,
      getSiteId: () => {
        throw new Error('getSiteId should not be called');
      },
      getTinybirdClient: () => {
        throw new Error('getTinybirdClient should not be called');
      },
      graphDependencies: {
        defaultEmailDesignSlug: 'test-default-design',
        formatEmailLexical: (lexical) => lexical,
      },
      labs: createFakeLabs(true),
      repository: createTestAutomationsRepository2(),
      urlUtils: {
        transformReadyToAbsolute: () => {
          throw new Error('transformReadyToAbsolute should not be called');
        },
      },
      validateEmailLexical: async (lexical) => lexical === NON_EMPTY_EMAIL_LEXICAL,
      ...overrides,
    });

  const testRescheduling = (method: 'deferStep' | 'retryStep', expectedAttempts?: number) => {
    const step = { id: 'step-id', locked_by: 'lock-id', step_attempts: 3 };
    const readyAt = new Date('2026-01-02T03:04:05Z');

    it.each([true, false])(
      'handles an active step when the update returns %s',
      async function (updated) {
        const updateLockedRunStep = vi.fn<Repository['updateLockedRunStep']>(() => updated);
        const repository = createTestAutomationsRepository2({
          isAutomationActiveForRunStep: (_, id) => id === step.id,
          updateLockedRunStep,
        });
        const api = createApi({ repository });

        await expect(api[method](step, readyAt)).resolves.toBe(
          method === 'retryStep' ? updated : undefined,
        );

        expect(updateLockedRunStep).toHaveBeenCalledExactlyOnceWith(expect.anything(), step, {
          status: 'pending',
          started_at: null,
          finished_at: null,
          ready_at: readyAt,
          step_attempts: expectedAttempts,
          updated_at: expect.any(Date),
        });
      },
    );

    it('ends the step if the automation is inactive', async function () {
      const updateLockedRunStep = vi.fn<Repository['updateLockedRunStep']>(() => true);
      const repository = createTestAutomationsRepository2({
        isAutomationActiveForRunStep: () => false,
        updateLockedRunStep,
      });
      const api = createApi({ repository });

      await expect(api[method](step, readyAt)).resolves.toBe(
        method === 'retryStep' ? false : undefined,
      );
      expect(updateLockedRunStep).toHaveBeenCalledExactlyOnceWith(expect.anything(), step, {
        status: 'automation disabled',
        finished_at: expect.any(Date),
        updated_at: expect.any(Date),
      });
    });
  };

  describe('alphabetical key order', function () {
    it('keeps its keys in alphabetical order for consistency', function () {
      const api = createApi();

      const actual = Object.keys(api);
      const expected = actual.toSorted();

      expect(actual).toEqual(expected);
    });
  });

  alphabeticalDescribe('add', function () {
    const wait: AddAutomationData['actions'][number] = {
      id: ObjectId().toHexString(),
      type: 'wait',
      data: { wait_hours: 1 },
    };
    const email: AddAutomationData['actions'][number] = {
      id: ObjectId().toHexString(),
      type: 'send_email',
      data: {
        email_subject: 'Welcome',
        email_lexical: NON_EMPTY_EMAIL_LEXICAL,
        email_design_setting_id: ObjectId().toHexString(),
      },
    };
    const valid: AddAutomationData = {
      name: 'New automation',
      description: '',
      trigger_rules: [
        { trigger_type: 'free_signup', scope: null, product_id: null, direction: null },
      ],
      status: 'active',
      actions: [wait, email],
      edges: [{ source_action_id: wait.id, target_action_id: email.id }],
    };

    it('rejects invalid graphs and email content before opening a transaction', async function () {
      const repository = createTestAutomationsRepository2();
      const withTransaction = vi.spyOn(repository, 'withTransaction');
      const api = createApi({ repository });
      const invalidPayloads: AddAutomationData[] = [
        { ...valid, actions: [wait, wait] },
        { ...valid, edges: [] },
        {
          ...valid,
          edges: [{ source_action_id: wait.id, target_action_id: ObjectId().toHexString() }],
        },
        { ...valid, actions: [] },
        ...[
          { email_lexical: 'invalid' },
          { email_subject: '' },
          { email_lexical: EMPTY_EMAIL_LEXICAL },
        ].map((overrides) => ({
          ...valid,
          actions: [{ ...email, data: { ...email.data, ...overrides } }],
          edges: [],
        })),
      ];
      for (const payload of invalidPayloads) {
        await assert.rejects(api.add(payload), {
          errorType: 'ValidationError',
          statusCode: 422,
        });
      }
      expect(withTransaction).not.toHaveBeenCalled();
    });
  });

  alphabeticalDescribe('browseActionLinks', function () {
    const automationId = ObjectId().toHexString();
    const actionId = ObjectId().toHexString();
    const absoluteUrls = new Map([
      ['__GHOST_URL__/zeta/', 'https://site.example/zeta/'],
      ['https://example.com/alpha', 'https://example.com/alpha'],
    ]);
    const urlUtils = {
      transformReadyToAbsolute: (url: string) => {
        const absoluteUrl = absoluteUrls.get(url);
        if (absoluteUrl === undefined) {
          throw new Error(`Unexpected URL ${url}`);
        }
        return absoluteUrl;
      },
    };
    const automationHasAction: Repository['automationHasAction'] = (_, automation, action) =>
      automation === automationId && action === actionId;

    it('returns absolute URLs with click counts in repository order', async function () {
      const getActionLinks = vi.fn<Repository['getActionLinks']>(() => [
        { url: '__GHOST_URL__/zeta/', clicked_count: 3 },
        { url: 'https://example.com/alpha', clicked_count: 0 },
      ]);
      const api = createApi({
        repository: createTestAutomationsRepository2({ automationHasAction, getActionLinks }),
        urlUtils,
      });

      await expect(api.browseActionLinks(automationId, actionId)).resolves.toEqual([
        { url: 'https://site.example/zeta/', clicked_count: 3 },
        { url: 'https://example.com/alpha', clicked_count: 0 },
      ]);
      expect(getActionLinks).toHaveBeenCalledExactlyOnceWith(expect.anything(), actionId);
    });

    it('returns an empty list for an action without links', async function () {
      const api = createApi({
        repository: createTestAutomationsRepository2({
          automationHasAction,
          getActionLinks: () => [],
        }),
      });

      await expect(api.browseActionLinks(automationId, actionId)).resolves.toEqual([]);
    });

    it('rejects an action the automation does not have before reading links', async function () {
      const api = createApi({
        repository: createTestAutomationsRepository2({ automationHasAction }),
      });

      await expect(
        api.browseActionLinks(ObjectId().toHexString(), actionId),
      ).rejects.toBeInstanceOf(errors.NotFoundError);
      await expect(
        api.browseActionLinks(automationId, ObjectId().toHexString()),
      ).rejects.toBeInstanceOf(errors.NotFoundError);
    });
  });

  alphabeticalDescribe('browseRuns', function () {
    it('rejects an invalid cursor before looking up the automation or Tinybird client', async function () {
      await expect(createApi().browseRuns('unknown', { cursor: 'invalid' })).rejects.toBeInstanceOf(
        errors.ValidationError,
      );
    });

    it('reports a missing automation before loading the Tinybird client', async function () {
      const repository = createTestAutomationsRepository2({ automationExists: () => false });
      await expect(createApi({ repository }).browseRuns('unknown')).rejects.toBeInstanceOf(
        errors.NotFoundError,
      );
    });

    it('returns the run with a null member when Core cannot hydrate it', async function () {
      const run = {
        id: ObjectId().toHexString(),
        created_at: '2026-01-01T00:00:00.000Z',
        status: 'completed',
        failed: false,
      };
      const repository = createTestAutomationsRepository2({
        automationExists: () => true,
        getRunMembers: () => new Map(),
      });
      const api = createApi({
        repository,
        getTinybirdClient: () => ({ fetch: async () => [run] }),
      });

      await expect(api.browseRuns('automation-id', { search: '  ' })).resolves.toEqual({
        data: [{ ...run, member: null }],
        meta: { pagination: { limit: 50, next_cursor: null } },
      });
    });
  });

  alphabeticalDescribe('deferStep', () => testRescheduling('deferStep', 2));

  alphabeticalDescribe('edit', function () {
    const automationId = ObjectId().toHexString();
    const first = {
      id: ObjectId().toHexString(),
      type: 'wait',
      data: { wait_hours: 1 },
    } satisfies AddAutomationData['actions'][number];
    const second = { ...first, id: ObjectId().toHexString() };
    const third = { ...first, id: ObjectId().toHexString() };
    const fourth = { ...first, id: ObjectId().toHexString() };
    const edge = (source: typeof first, target: typeof first) => ({
      source_action_id: source.id,
      target_action_id: target.id,
    });
    const email = (emailLexical: string, emailSubject = 'Welcome') =>
      ({
        id: ObjectId().toHexString(),
        type: 'send_email',
        data: {
          email_subject: emailSubject,
          email_lexical: emailLexical,
          email_design_setting_id: 'default-automated-email',
        },
      }) satisfies AddAutomationData['actions'][number];

    it.each([
      { actions: [], edges: [edge(first, second)], message: /edges must reference actions/ },
      {
        actions: [first, second],
        edges: [edge(first, second), edge(first, second)],
        message: /edges must be unique/,
      },
      {
        actions: [first, second, third, fourth],
        edges: [edge(first, second), edge(third, fourth), edge(fourth, third)],
        message: /graph must be a single linear path/,
      },
    ])('rejects invalid graph edges ($message)', async function ({ actions, edges, message }) {
      await assert.rejects(createApi().edit(automationId, { status: 'inactive', actions, edges }), {
        errorType: 'ValidationError',
        property: 'edges',
        message,
      });
    });

    it.each([
      { action: email(NON_EMPTY_EMAIL_LEXICAL, ''), message: /subject line/ },
      { action: email(EMPTY_EMAIL_LEXICAL), message: /body/ },
    ])(
      'requires complete email content on activation ($message)',
      async function ({ action, message }) {
        await assert.rejects(
          createApi().edit(automationId, { status: 'active', actions: [action], edges: [] }),
          { errorType: 'ValidationError', property: 'actions', message },
        );
      },
    );

    it.each(['active', 'inactive', 'archived'] satisfies AddAutomationData['status'][])(
      'rejects malformed email JSON when %s',
      async function (status) {
        await assert.rejects(
          edit(automationId, { status, actions: [email('{"root":')], edges: [] }),
          /well-formed Lexical document/,
        );
      },
    );

    it.each([
      ['a missing root', { children: [] }],
      ['a null node', { root: { children: [null], type: 'root', version: 1 } }],
      [
        'a paragraph without children',
        { root: { children: [{ type: 'paragraph', version: 1 }], type: 'root', version: 1 } },
      ],
      [
        'an unknown node',
        { root: { children: [{ type: 'unknown-node', version: 1 }], type: 'root', version: 1 } },
      ],
    ])('rejects a draft email with %s', async function (_case, lexical) {
      await assert.rejects(
        edit(automationId, {
          status: 'inactive',
          actions: [email(JSON.stringify(lexical))],
          edges: [],
        }),
        /well-formed Lexical document/,
      );
    });

    it('rejects an invalid graph before checking whether the automation exists', async function () {
      const api = createApi({
        repository: createTestAutomationsRepository2({
          lockAutomationChanges: () => {},
          loadAutomation: () => null,
        }),
      });
      const missingId = ObjectId().toHexString();

      await assert.rejects(api.edit(missingId, { status: 'active', actions: [], edges: [] }), {
        errorType: 'ValidationError',
        property: 'actions',
        message: 'Active automations require at least one action.',
      });
      await assert.rejects(api.edit(missingId, { status: 'inactive' }), {
        errorType: 'NotFoundError',
        message: 'Automation not found.',
      });
    });
  });

  alphabeticalDescribe('fetchAndLockSteps', function () {
    it('handles a completely empty queue', async function () {
      const repository = createTestAutomationsRepository2({
        findReadyStepIds: () => [],
        findNextPendingReadyAt: () => null,
      });
      const api = createApi({ repository });

      assert.deepEqual(await api.fetchAndLockSteps(100), {
        steps: [],
        nextStepReadyAt: null,
      });
    });

    it('handles a queue with nothing ready yet', async function () {
      const nextStepReadyAt = new Date();
      const repository = createTestAutomationsRepository2({
        findReadyStepIds: () => [],
        findNextPendingReadyAt: () => nextStepReadyAt,
      });
      const api = createApi({ repository });

      assert.deepEqual(await api.fetchAndLockSteps(100), {
        steps: [],
        nextStepReadyAt,
      });
    });

    it('passes appropriate arguments when finding ready steps', async function () {
      const repository = createTestAutomationsRepository2({
        findReadyStepIds: (_trx, options) => {
          assert.equal(options.limit, 100);
          assert(options.now instanceof Date);
          assert(options.staleLockCutoff < options.now);
          return [];
        },
        findNextPendingReadyAt: () => null,
      });
      const api = createApi({ repository });

      await api.fetchAndLockSteps(100);
    });

    it('handles a total failure to lock any steps', async function () {
      const nextStepReadyAt = new Date();
      const repository = createTestAutomationsRepository2({
        findReadyStepIds: () => ['first', 'second'],
        lockReadySteps: noop,
        loadLockedSteps: () => [],
        getTriggerRulesForAutomations: () => [],
        findNextPendingReadyAt: () => nextStepReadyAt,
      });
      const api = createApi({ repository });

      assert.deepEqual(await api.fetchAndLockSteps(2), { steps: [], nextStepReadyAt });
    });

    it('handles locking only some of the candidate steps', async function () {
      const rule = {
        id: 'rule',
        automation_id: 'a',
        created_at: new Date(),
        trigger_type: 'free_signup',
        scope: null,
        product_id: null,
        direction: null,
        label_id: null,
      } as const;
      const repository = createTestAutomationsRepository2({
        findReadyStepIds: () => ['1', '2', '3', '4'],
        lockReadySteps: noop,
        loadLockedSteps: (_trx, ids, locked_by) =>
          ids
            .filter((id) => id !== '4')
            .map((id) => ({
              id,
              locked_by,
              automation_id: id === '2' ? 'b' : 'a',
              automation_status: 'active' as const,
              automation_run_id: 'run',
              member_id: null,
              member_email: 'member@example.com',
              action_id: 'action',
              automation_action_revision_id: 'revision',
              ready_at: new Date(),
              priority: 10,
              step_attempts: 1,
              type: 'wait' as const,
              wait_hours: 1,
            })),
        getTriggerRulesForAutomations: () => [rule],
        findNextPendingReadyAt: () => null,
      });
      const api = createApi({ repository });

      const { steps, nextStepReadyAt } = await api.fetchAndLockSteps(4);
      assert.deepEqual(
        {
          claimed: steps.map((step) => ({ id: step.id, rules: step.automation_trigger_rules })),
          nextStepReadyAt,
        },
        {
          claimed: [
            { id: '1', rules: [rule] },
            { id: '2', rules: [] },
            { id: '3', rules: [rule] },
          ],
          nextStepReadyAt: null,
        },
      );
    });

    it('uses the same time and stale lock cutoff for selection and locking', async function () {
      let selection: Parameters<Repository['findReadyStepIds']>[1] | undefined;
      let lock: Parameters<Repository['lockReadySteps']>[1] | undefined;
      const repository = createTestAutomationsRepository2({
        findReadyStepIds: (_trx, options) => {
          selection = options;
          return ['first'];
        },
        lockReadySteps: (_trx, options) => {
          lock = options;
        },
        loadLockedSteps: () => [],
        getTriggerRulesForAutomations: () => [],
        findNextPendingReadyAt: () => null,
      });
      const api = createApi({ repository });

      await api.fetchAndLockSteps(1);
      assert.ok(selection);
      assert.ok(lock);
      assert.equal(lock.now, selection.now);
      assert.equal(lock.staleLockCutoff, selection.staleLockCutoff);
    });

    it.each([null, new Date('2030-01-01T00:00:00Z')])(
      'locks every candidate with next pending time %s',
      async function (pendingAt) {
        const candidateIds = ['first', 'second'];
        const readyAt = new Date('2026-01-01T00:00:00Z');
        let lockId: string;
        const repository = createTestAutomationsRepository2({
          findReadyStepIds: () => candidateIds,
          lockReadySteps: (_trx, options) => {
            assert.deepEqual(options.candidateIds, candidateIds);
            assert.ok(options.lockId);
            ({ lockId } = options);
          },
          loadLockedSteps: (_trx, ids, owner) => {
            assert.deepEqual(ids, candidateIds);
            assert.equal(owner, lockId);
            return ids.map((id) => ({
              id,
              locked_by: owner,
              automation_id: 'automation',
              automation_status: 'active' as const,
              automation_run_id: 'run',
              member_id: null,
              member_email: 'member@example.com',
              action_id: 'action',
              automation_action_revision_id: 'revision',
              ready_at: readyAt,
              priority: 10,
              step_attempts: 1,
              type: 'wait' as const,
              wait_hours: 1,
            }));
          },
          getTriggerRulesForAutomations: () => [],
          findNextPendingReadyAt: () => pendingAt,
        });
        const api = createApi({ repository });

        const { steps, nextStepReadyAt } = await api.fetchAndLockSteps(candidateIds.length);
        assert.deepEqual(
          { stepIds: steps.map((step) => step.id), nextStepReadyAt },
          { stepIds: candidateIds, nextStepReadyAt: pendingAt },
        );
      },
    );
  });

  alphabeticalDescribe('finishStepAndEnqueueNext', function () {
    const step = {
      id: 'step',
      locked_by: 'runner',
      action_id: 'action',
      automation_run_id: 'run',
      priority: 20,
    };

    it('stops if the step is no longer locked by this runner', async function () {
      const repository = createTestAutomationsRepository2({ updateLockedRunStep: () => false });

      assert.equal(await createApi({ repository }).finishStepAndEnqueueNext(step), null);
    });

    it('finishes without enqueueing when there is no next action', async function () {
      const repository = createTestAutomationsRepository2({
        findNextActionRevision: () => null,
        updateLockedRunStep: (_connection, locked, changes) => {
          assert.deepEqual(locked, step);
          assert.equal(changes.status, 'finished');
          return true;
        },
      });

      assert.equal(await createApi({ repository }).finishStepAndEnqueueNext(step), null);
    });

    it.each([
      [{ type: 'send_email' }, null, 0],
      [{ type: 'wait', wait_hours: 2 }, null, 2 * 3600000],
      [{ type: 'wait', wait_hours: 2 }, 2500, 5000],
    ] as const)(
      'enqueues %o with multiplier %s',
      async function (action, fakeWaitHoursMultiplier, delay) {
        const inserted: RunStepToInsert[] = [];
        const repository = createTestAutomationsRepository2({
          updateLockedRunStep: () => true,
          findNextActionRevision: () => ({
            ...action,
            action_id: 'next',
            automation_action_revision_id: 'revision',
          }),
          insertRunSteps: (_connection, rows) => {
            inserted.push(...rows);
          },
        });
        const api = createApi({ repository, fakeWaitHoursMultiplier });

        const readyAt = await api.finishStepAndEnqueueNext(step);

        assert.equal(inserted.length, 1);
        const next = inserted[0];
        assert(next);
        assert.equal(next.automation_action_revision_id, 'revision');
        assert.equal(next.automation_run_id, step.automation_run_id);
        assert.equal(next.priority, step.priority);
        assert.deepEqual(next.ready_at, readyAt);
        assert.equal(next.ready_at.getTime() - next.created_at.getTime(), delay);
      },
    );
  });

  alphabeticalDescribe('getMemberEnrollments', function () {
    it('returns automation IDs from the repository', async function () {
      const memberId = ObjectId().toHexString();
      const automationIds = [ObjectId().toHexString(), ObjectId().toHexString()];
      const repository = createTestAutomationsRepository2({
        getMemberEnrollments: (_connection, requestedMemberId) => {
          assert.equal(requestedMemberId, memberId);
          return automationIds;
        },
      });
      const api = createApi({ repository, labs: createFakeLabs(false, false) });

      assert.deepEqual(await api.getMemberEnrollments(memberId), automationIds);
    });
  });

  alphabeticalDescribe('getNumberOfAutomations', function () {
    it('returns the number of automations', async function () {
      const repository = createTestAutomationsRepository2({
        getNumberOfAutomations: () => 123,
      });
      const api = createApi({ repository });

      await expect(api.getNumberOfAutomations()).resolves.toBe(123);
    });
  });

  alphabeticalDescribe('hasActiveLabelAddedTrigger', function () {
    it('looks up the requested label', async function () {
      const hasActiveLabelAddedTrigger = vi.fn().mockResolvedValue(true);
      const repository = createTestAutomationsRepository2({ hasActiveLabelAddedTrigger });
      const api = createApi({ repository });
      expect(await api.hasActiveLabelAddedTrigger('label')).toBe(true);
      expect(hasActiveLabelAddedTrigger).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        'label',
      );
    });
  });

  alphabeticalDescribe('markStepTerminal', function () {
    const now = new Date('2026-01-02T03:04:05Z');
    const step = { id: 'step-id', locked_by: 'lock-id' };

    beforeEach(function () {
      vi.useFakeTimers();
      vi.setSystemTime(now);
    });

    afterEach(function () {
      vi.useRealTimers();
    });

    it.each([true, false])(
      'finishes the locked step with its status and returns %s when the repository does',
      async function (updated) {
        const updateLockedRunStep = vi.fn<Repository['updateLockedRunStep']>(() => updated);
        const repository = createTestAutomationsRepository2({ updateLockedRunStep });

        await expect(
          createApi({ repository }).markStepTerminal(step, 'member unsubscribed'),
        ).resolves.toBe(updated);

        expect(updateLockedRunStep).toHaveBeenCalledOnce();
        const [, lockedStep, changes] = updateLockedRunStep.mock.calls[0];
        expect(lockedStep).toEqual(step);
        // Completion only: no started_at or ready_at changes.
        expect(changes).toStrictEqual({
          status: 'member unsubscribed',
          finished_at: now,
          updated_at: now,
        });
      },
    );
  });

  alphabeticalDescribe('notify', function () {
    type FirstAction = Awaited<ReturnType<Repository['findFirstActionRevisions']>>[number];

    let repository: ReturnType<typeof createTestAutomationsRepository2>;
    let domainEvents: { dispatch: ReturnType<typeof vi.fn<(event: unknown) => unknown>> };
    let event: Extract<
      Parameters<ReturnType<typeof createApi>['notify']>[0],
      { eventName: 'membership_started' }
    >;
    let firstActions: FirstAction[];
    let runs: Array<Pick<RunToInsert, 'id' | 'automation_id' | 'member_id'>>;
    let steps: RunStepToInsert[];

    const now = new Date('2026-01-02T03:04:05Z');

    const createFirstAction = (): FirstAction => ({
      automation_id: ObjectId().toHexString(),
      action_id: ObjectId().toHexString(),
      automation_action_revision_id: ObjectId().toHexString(),
      type: 'wait',
      wait_hours: 2,
    });

    beforeEach(function () {
      vi.useFakeTimers();
      vi.setSystemTime(now);

      firstActions = [];
      runs = [];
      steps = [];
      domainEvents = { dispatch: vi.fn<(event: unknown) => unknown>() };
      event = {
        eventName: 'membership_started',
        source: 'member',
        memberId: ObjectId().toHexString(),
        memberStatus: 'free',
        previousMemberStatus: null,
        memberTierIds: [],
      };

      repository = createTestAutomationsRepository2({
        fetchAndLockMembers: () => [{ id: event.memberId, email: 'stored@example.com' }],
        findAutomationMemberEnrollments: (_connection, automationIds, memberIds) =>
          runs.filter(
            (run) => automationIds.includes(run.automation_id) && memberIds.includes(run.member_id),
          ),
        findFirstActionRevisions: () => firstActions,
        insertRuns: (_connection, toInsert) => {
          runs.push(...toInsert);
        },
        insertRunSteps: (_connection, toInsert) => {
          steps.push(...toInsert);
        },
      });
    });

    afterEach(function () {
      vi.useRealTimers();
    });

    it('does nothing if the labs flag is disabled', async function () {
      const withTransaction = vi.fn();
      const api = createApi({
        labs: createFakeLabs(false),
        repository: { ...repository, withTransaction },
        domainEvents,
      });

      await api.notify(event);
      await api.notify({
        ...event,
        eventName: 'paid_subscription_changed',
        previousMemberStatus: 'paid',
        previousMemberTierIds: ['basic'],
      });
      await api.notify({
        eventName: 'label_added',
        labelId: 'label',
        memberIds: ['member'],
        isBulk: false,
      });

      expect(withTransaction).not.toHaveBeenCalled();
      expect(domainEvents.dispatch).not.toHaveBeenCalled();
    });

    it('ignores label additions before opening a transaction when lead magnets are disabled', async function () {
      const withTransaction = vi.fn();
      const api = createApi({
        labs: createFakeLabs(true, false),
        repository: { ...repository, withTransaction },
        domainEvents,
      });

      await api.notify({
        eventName: 'label_added',
        labelId: 'label',
        memberIds: ['member'],
        isBulk: false,
      });

      expect(withTransaction).not.toHaveBeenCalled();
      expect(domainEvents.dispatch).not.toHaveBeenCalled();
    });

    it('still processes membership events when only lead magnets are disabled', async function () {
      const withTransaction = vi.fn().mockResolvedValue(false);
      const api = createApi({
        labs: createFakeLabs(true, false),
        repository: { ...repository, withTransaction },
      });

      await api.notify(event);
      await api.notify({
        ...event,
        eventName: 'paid_subscription_changed',
        previousMemberStatus: 'paid',
        previousMemberTierIds: ['basic'],
      });

      expect(withTransaction).toHaveBeenCalledTimes(2);
    });

    it.each(['admin', 'api', 'import', 'system'] as const)(
      'does nothing for %s signup sources',
      async function (source) {
        const withTransaction = vi.fn();
        const api = createApi({ repository: { ...repository, withTransaction } });

        await api.notify({ ...event, source });
        await api.notify({
          ...event,
          eventName: 'paid_subscription_changed',
          source,
          previousMemberStatus: 'paid',
          previousMemberTierIds: ['basic'],
        });

        expect(withTransaction).not.toHaveBeenCalled();
        expect(domainEvents.dispatch).not.toHaveBeenCalled();
      },
    );

    it('does nothing for comped signups and gift-to-paid transitions', async function () {
      const withTransaction = vi.fn();
      const api = createApi({ repository: { ...repository, withTransaction } });

      await api.notify({ ...event, memberStatus: 'comped' });
      await api.notify({ ...event, memberStatus: 'paid', previousMemberStatus: 'gift' });

      expect(withTransaction).not.toHaveBeenCalled();
      expect(domainEvents.dispatch).not.toHaveBeenCalled();
    });

    it('does not start tier-change automations for unchanged tiers, free memberships, or changes to or from complimentary memberships', async function () {
      const withTransaction = vi.fn();
      const api = createApi({ repository: { ...repository, withTransaction } });

      const changed = {
        ...event,
        eventName: 'paid_subscription_changed' as const,
        previousMemberStatus: 'paid' as const,
        previousMemberTierIds: ['basic'],
      };
      await api.notify({ ...changed, memberTierIds: ['basic'] });
      await api.notify({ ...changed, previousMemberStatus: 'free' });
      await api.notify({ ...changed, previousMemberStatus: 'comped' });
      await api.notify({ ...changed, memberStatus: 'comped' });

      expect(withTransaction).not.toHaveBeenCalled();
      expect(domainEvents.dispatch).not.toHaveBeenCalled();
    });

    it('matches gift signups against paid automations', async function () {
      const findFirstActionRevisions = vi.fn().mockReturnValue([]);
      const api = createApi({ repository: { ...repository, findFirstActionRevisions } });

      await api.notify({ ...event, memberStatus: 'gift', memberTierIds: ['tier'] });

      expect(findFirstActionRevisions).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
        eventName: 'membership_started',
        memberStatus: 'paid',
        memberTierIds: ['tier'],
      });
    });

    it('treats gift memberships like paid memberships when signing up or changing tiers', async function () {
      const findFirstActionRevisions = vi.fn(() => []);
      const api = createApi({ repository: { ...repository, findFirstActionRevisions } });
      await api.notify({
        ...event,
        eventName: 'membership_started',
        memberStatus: 'gift',
        previousMemberStatus: null,
      });
      expect(findFirstActionRevisions).toHaveBeenLastCalledWith(expect.anything(), {
        eventName: 'membership_started',
        memberStatus: 'paid',
        memberTierIds: [],
      });
      await api.notify({
        ...event,
        eventName: 'paid_subscription_changed',
        memberStatus: 'gift',
        previousMemberStatus: 'gift',
        previousMemberTierIds: ['basic'],
        memberTierIds: ['premium'],
      });
      expect(findFirstActionRevisions).toHaveBeenLastCalledWith(expect.anything(), {
        eventName: 'paid_subscription_changed',
        memberStatus: 'paid',
        previousMemberTierIds: ['basic'],
        memberTierIds: ['premium'],
      });
    });

    it('locks the members before any other repository operation', async function () {
      firstActions = [createFirstAction()];
      const findFirstActionRevisions = vi.fn(repository.findFirstActionRevisions);
      const fetchAndLockMembers = vi.fn(repository.fetchAndLockMembers);
      const findAutomationMemberEnrollments = vi.fn(repository.findAutomationMemberEnrollments);
      const insertRuns = vi.fn();
      const insertRunSteps = vi.fn();
      const api = createApi({
        repository: {
          ...repository,
          findAutomationMemberEnrollments,
          fetchAndLockMembers,
          findFirstActionRevisions,
          insertRuns,
          insertRunSteps,
        },
        domainEvents,
      });
      await api.notify(event);
      expect(fetchAndLockMembers).toHaveBeenCalledBefore(findFirstActionRevisions);
      expect(fetchAndLockMembers).toHaveBeenCalledBefore(findAutomationMemberEnrollments);
      expect(fetchAndLockMembers).toHaveBeenCalledBefore(insertRuns);
      expect(fetchAndLockMembers).toHaveBeenCalledBefore(insertRunSteps);
    });

    it('enrolls the member in matching automations and queues their first actions', async function () {
      const wait = createFirstAction();
      const email: FirstAction = { ...createFirstAction(), type: 'send_email' };
      firstActions = [wait, email];
      const api = createApi({ repository, domainEvents });

      await api.notify(event);

      expect(runs).toEqual(
        firstActions.map((action) => ({
          id: expect.any(String),
          automation_id: action.automation_id,
          member_id: event.memberId,
          member_email: 'stored@example.com',
          created_at: now,
          updated_at: now,
        })),
      );
      expect(steps).toEqual([
        {
          id: expect.any(String),
          automation_run_id: runs[0].id,
          automation_action_revision_id: wait.automation_action_revision_id,
          created_at: now,
          updated_at: now,
          priority: 10,
          ready_at: new Date('2026-01-02T05:04:05Z'),
        },
        {
          id: expect.any(String),
          automation_run_id: runs[1].id,
          automation_action_revision_id: email.automation_action_revision_id,
          created_at: now,
          updated_at: now,
          priority: 10,
          ready_at: now,
        },
      ]);
      expect(new Set([...runs, ...steps].map((row) => row.id)).size).toBe(4);
      expect(domainEvents.dispatch).toHaveBeenCalledExactlyOnceWith(
        expect.any(StartAutomationsPollEvent),
      );
    });

    it.each(['membership_started', 'paid_subscription_changed'] as const)(
      'reads the member email for %s events',
      async function (eventName) {
        firstActions = [createFirstAction()];
        const api = createApi({ repository, domainEvents });
        await api.notify({
          ...event,
          eventName,
          previousMemberStatus: 'paid',
          previousMemberTierIds: ['previous-tier'],
        });
        expect(runs).toEqual([expect.objectContaining({ member_email: 'stored@example.com' })]);
      },
    );

    it.each([
      { expectedPriority: 10, isBulk: false },
      { expectedPriority: 20, isBulk: true },
    ])(
      'enrolls labeled members with priority $expectedPriority when isBulk=$isBulk',
      async function ({ expectedPriority, isBulk }) {
        const members = [
          { id: 'member-1', email: 'first@example.com' },
          { id: 'member-2', email: 'second@example.com' },
        ];
        const wait = createFirstAction();
        const email: FirstAction = { ...createFirstAction(), type: 'send_email' };
        firstActions = [wait, email];
        const findAutomationMemberEnrollments = vi.fn(repository.findAutomationMemberEnrollments);
        const findFirstActionRevisions = vi.fn(() => firstActions);
        const api = createApi({
          repository: {
            ...repository,
            findAutomationMemberEnrollments,
            fetchAndLockMembers: () => members,
            findFirstActionRevisions,
          },
          domainEvents,
        });

        await api.notify({
          eventName: 'label_added',
          labelId: 'label',
          memberIds: members.map(({ id }) => id),
          isBulk,
        });

        expect(findAutomationMemberEnrollments).toHaveBeenCalledExactlyOnceWith(
          expect.anything(),
          firstActions.map((action) => action.automation_id),
          ['member-1', 'member-2'],
        );
        expect(findFirstActionRevisions).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
          eventName: 'label_added',
          labelId: 'label',
        });
        expect(runs).toEqual(
          members.flatMap((member) =>
            firstActions.map((action) => ({
              id: expect.any(String),
              automation_id: action.automation_id,
              member_id: member.id,
              member_email: member.email,
              created_at: now,
              updated_at: now,
            })),
          ),
        );
        expect(steps).toEqual(
          runs.map((run) => ({
            id: expect.any(String),
            automation_run_id: run.id,
            automation_action_revision_id:
              run.automation_id === wait.automation_id
                ? wait.automation_action_revision_id
                : email.automation_action_revision_id,
            created_at: now,
            updated_at: now,
            priority: expectedPriority,
            ready_at:
              run.automation_id === wait.automation_id ? new Date('2026-01-02T05:04:05Z') : now,
          })),
        );
        expect(domainEvents.dispatch).toHaveBeenCalledExactlyOnceWith(
          expect.any(StartAutomationsPollEvent),
        );
      },
    );

    it('does nothing for an empty label event', async function () {
      const withTransaction = vi.fn(() => {
        throw new Error('withTransaction should not be called');
      });
      const api = createApi({
        repository: { ...repository, withTransaction },
        domainEvents,
      });
      await api.notify({
        eventName: 'label_added',
        labelId: 'label',
        memberIds: [],
        isBulk: false,
      });

      expect(withTransaction).not.toHaveBeenCalled();
      expect(domainEvents.dispatch).not.toHaveBeenCalled();
    });

    it('does not trigger when label has no matching automations', async function () {
      firstActions = [];
      const api = createApi({
        repository: {
          ...repository,
          fetchAndLockMembers: () => [{ id: 'member', email: 'member@example.com' }],
        },
        domainEvents,
      });
      await api.notify({
        eventName: 'label_added',
        labelId: 'label',
        memberIds: ['member'],
        isBulk: false,
      });
      expect(runs).toEqual([]);
      expect(steps).toEqual([]);
      expect(domainEvents.dispatch).not.toHaveBeenCalled();
    });

    it('does not trigger when label members are missing', async function () {
      firstActions = [createFirstAction()];
      const api = createApi({
        repository: { ...repository, fetchAndLockMembers: () => [] },
        domainEvents,
      });
      await api.notify({
        eventName: 'label_added',
        labelId: 'label',
        memberIds: ['member'],
        isBulk: false,
      });
      expect(runs).toEqual([]);
      expect(steps).toEqual([]);
      expect(domainEvents.dispatch).not.toHaveBeenCalled();
    });

    it.each(['free', 'paid'] as const)(
      'looks up matching automations for %s members',
      async function (memberStatus) {
        const memberTierIds = [ObjectId().toHexString(), ObjectId().toHexString()];
        const findFirstActionRevisions = vi.fn().mockReturnValue([]);
        const api = createApi({
          repository: { ...repository, findFirstActionRevisions },
          domainEvents,
        });

        await api.notify({ ...event, memberStatus, memberTierIds });

        expect(findFirstActionRevisions).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
          eventName: 'membership_started',
          memberStatus,
          memberTierIds,
        });
      },
    );

    it('skips signup automations the member has already entered while enrolling in new ones', async function () {
      const entered = createFirstAction();
      const available = createFirstAction();
      firstActions = [entered, available];
      runs = [
        {
          id: ObjectId().toHexString(),
          automation_id: entered.automation_id,
          member_id: event.memberId,
        },
      ];
      const api = createApi({ repository, domainEvents });

      await api.notify(event);

      expect(runs).toHaveLength(2);
      expect(runs[1]?.automation_id).toBe(available.automation_id);
      expect(steps).toHaveLength(1);
      expect(steps[0]?.automation_action_revision_id).toBe(available.automation_action_revision_id);
      expect(steps[0]?.automation_run_id).toBe(runs[1]?.id);
      expect(domainEvents.dispatch).toHaveBeenCalledExactlyOnceWith(
        expect.any(StartAutomationsPollEvent),
      );
    });

    it('skips "paid subscription changed" automations when the member has already entered that automation', async function () {
      firstActions.push(createFirstAction());
      const findFirstActionRevisions = vi.fn(() => firstActions);
      const api = createApi({
        repository: { ...repository, findFirstActionRevisions },
        domainEvents,
        labs: { isSet: (flag: string) => flag === 'automations' },
      });
      const changed = {
        ...event,
        eventName: 'paid_subscription_changed' as const,
        previousMemberStatus: 'paid' as const,
        previousMemberTierIds: ['basic'],
        memberTierIds: ['premium'],
        memberStatus: 'paid' as const,
      };
      await api.notify(changed);
      await api.notify(changed);
      expect(findFirstActionRevisions).toHaveBeenLastCalledWith(expect.anything(), {
        eventName: changed.eventName,
        memberStatus: changed.memberStatus,
        memberTierIds: changed.memberTierIds,
        previousMemberTierIds: changed.previousMemberTierIds,
      });
      expect(runs).toHaveLength(1);
      expect(steps).toHaveLength(1);
    });

    it('inserts no runs or steps when there are no matching automations', async function () {
      const api = createApi({ repository, domainEvents });

      await api.notify(event);

      expect(runs).toHaveLength(0);
      expect(steps).toHaveLength(0);
      expect(domainEvents.dispatch).not.toHaveBeenCalled();
    });

    it('applies the fake wait-hours multiplier when scheduling a wait action', async function () {
      firstActions = [createFirstAction()];
      const api = createApi({ repository, domainEvents, fakeWaitHoursMultiplier: 100 });

      await api.notify(event);

      expect(steps).toHaveLength(1);
      expect(steps[0].ready_at).toEqual(new Date(now.getTime() + 200));
    });

    it.each([
      'fetchAndLockMembers',
      'findAutomationMemberEnrollments',
      'findFirstActionRevisions',
      'insertRunSteps',
      'insertRuns',
    ] as const)('propagates %s failures without requesting a poll', async function (method) {
      firstActions = [createFirstAction()];
      const failure = new Error(`${method} failed`);
      const api = createApi({
        repository: {
          ...repository,
          [method]: () => {
            throw failure;
          },
        },
        domainEvents,
      });

      await expect(api.notify(event)).rejects.toBe(failure);

      expect(domainEvents.dispatch).not.toHaveBeenCalled();
    });
  });

  alphabeticalDescribe('read', function () {
    const row: AutomationRow = {
      id: 'automation-id',
      slug: null,
      name: 'Welcome flow',
      description: '',
      status: 'inactive',
      created_at: new Date('2026-01-02T03:04:05.123Z'),
      updated_at: new Date('2026-01-03T04:05:06.456Z'),
    };

    it('rejects a missing automation with a 404', async function () {
      const repository = createTestAutomationsRepository2({ loadAutomation: () => null });
      const api = createApi({ repository });

      await expect(api.read(ObjectId().toHexString())).rejects.toMatchObject({
        errorType: 'NotFoundError',
        statusCode: 404,
        message: 'Automation not found.',
      });
    });

    it.each([true, false])(
      'preserves waits and builds email stats (counts present: %s)',
      async function (hasCounts) {
        const storedLexical = '{"url":"__GHOST_URL__/archive/"}';
        const absoluteLexical = '{"url":"https://site.example/archive/"}';
        const repository = createTestAutomationsRepository2({
          loadAutomation: (_, id) => (id === row.id ? row : null),
          loadCurrentActions: () => [
            { id: 'wait-id', type: 'wait', wait_hours: 7 },
            {
              id: 'email-id',
              type: 'send_email',
              email_subject: 'Welcome',
              email_lexical: storedLexical,
              email_design_setting_id: 'design-id',
            },
          ],
          loadActionEmailCounts: () =>
            new Map(
              hasCounts
                ? [
                    [
                      'email-id',
                      { email_clicked_count: 2, email_sent_count: 7, email_opened_count: 4 },
                    ],
                  ]
                : [],
            ),
          loadEdgeRows: () => [{ source_action_id: 'wait-id', target_action_id: 'email-id' }],
          loadTriggerRuleDefinitions: () => [
            { trigger_type: 'free_signup', scope: null, product_id: null, direction: null },
          ],
        });
        const api = createApi({
          repository,
          urlUtils: {
            transformReadyToAbsolute: (lexical) =>
              lexical === storedLexical ? absoluteLexical : lexical,
          },
        });

        await expect(api.read(row.id)).resolves.toEqual({
          ...row,
          created_at: '2026-01-02T03:04:05.000Z',
          updated_at: '2026-01-03T04:05:06.000Z',
          actions: [
            { id: 'wait-id', type: 'wait', data: { wait_hours: 7 } },
            {
              id: 'email-id',
              type: 'send_email',
              data: {
                email_subject: 'Welcome',
                email_lexical: absoluteLexical,
                email_design_setting_id: 'design-id',
              },
              stats: hasCounts
                ? {
                    email_clicked_count: 2,
                    email_sent_count: 7,
                    email_opened_count: 4,
                    opened_rate: 57,
                    clicked_rate: 29,
                  }
                : {
                    email_clicked_count: 0,
                    email_sent_count: 0,
                    email_opened_count: 0,
                    opened_rate: null,
                    clicked_rate: null,
                  },
            },
          ],
          edges: [{ source_action_id: 'wait-id', target_action_id: 'email-id' }],
          trigger_rules: [
            { trigger_type: 'free_signup', scope: null, product_id: null, direction: null },
          ],
        });
      },
    );

    it('rejects an automation without trigger rules', async function () {
      const repository = createTestAutomationsRepository2({
        loadAutomation: () => row,
        loadCurrentActions: () => [],
        loadActionEmailCounts: () => new Map(),
        loadEdgeRows: () => [],
        loadTriggerRuleDefinitions: () => [],
      });
      const api = createApi({ repository });

      await expect(api.read(row.id)).rejects.toMatchObject({
        errorType: 'InternalServerError',
        message: `No trigger rules for automation ${row.id}`,
      });
    });
  });

  alphabeticalDescribe('readPerformanceStats', function () {
    const automationId = ObjectId().toHexString();
    const row = (date: string, inProgress: number) => ({
      date,
      in_progress_run_count: inProgress,
      completed_run_count: 1,
      exited_early_run_count: 0,
      invalid_run_count: 0,
    });
    const createStatsApi = (rows: unknown) => {
      const fetch = vi.fn(async () => rows);
      const api = createApi({
        repository: createTestAutomationsRepository2({ automationExists: () => true }),
        getTinybirdClient: () => ({ fetch }),
      });
      return { api, fetch };
    };

    it('rejects a missing automation before reading options or Tinybird', async function () {
      const api = createApi({
        repository: createTestAutomationsRepository2({ automationExists: () => false }),
      });

      await expect(
        api.readPerformanceStats(automationId, { timezone: 'Not/A_Zone' }),
      ).rejects.toBeInstanceOf(errors.NotFoundError);
    });

    it('fails when Tinybird is unavailable', async function () {
      const api = createApi({
        repository: createTestAutomationsRepository2({ automationExists: () => true }),
        getTinybirdClient: () => null,
      });

      await expect(
        api.readPerformanceStats(automationId, { timezone: 'Not/A_Zone' }),
      ).rejects.toBeInstanceOf(errors.InternalServerError);
    });

    it('returns the requested window in the requested timezone', async function () {
      const { api, fetch } = createStatsApi([
        row('2026-01-01T05:00:00Z', 2),
        row('2026-01-02T03:00:00Z', 0),
      ]);

      await expect(
        api.readPerformanceStats(automationId, {
          date_from: '2026-01-01',
          date_to: '2026-01-01',
          timezone: 'America/New_York',
        }),
      ).resolves.toEqual({
        automation_id: automationId,
        total_run_count: 4,
        in_progress_run_count: 2,
        completed_run_count: 2,
        exited_early_run_count: 0,
        entries: [
          { date: '2026-01-01T05:00:00Z', count: 3 },
          { date: '2026-01-02T03:00:00Z', count: 1 },
        ],
        entry_window: {
          date_from: '2026-01-01',
          date_to: '2026-01-02',
          bucket: 'hour',
          timezone: 'America/New_York',
        },
      });
      expect(fetch).toHaveBeenCalledExactlyOnceWith('api_automation_performance_stats', {
        version: '',
        automationId,
        timezone: 'America/New_York',
        dateFrom: '2026-01-01',
        dateTo: '2026-01-02',
      });
    });

    it('returns the window Tinybird covered when none was requested', async function () {
      const { api } = createStatsApi([row('2026-01-01', 0), row('2026-01-03', 0)]);

      await expect(api.readPerformanceStats(automationId)).resolves.toMatchObject({
        entry_window: {
          date_from: '2026-01-01',
          date_to: '2026-01-04',
          bucket: 'day',
          timezone: 'UTC',
        },
      });
    });

    it('fails when Tinybird returns an invalid response', async function () {
      const logError = vi.spyOn(logging, 'error').mockImplementation(noop);
      onTestFinished(() => logError.mockRestore());
      const { api } = createStatsApi([]);

      await expect(api.readPerformanceStats(automationId)).rejects.toBeInstanceOf(
        errors.InternalServerError,
      );
    });
  });

  alphabeticalDescribe('readRunHistory', function () {
    const automationId = ObjectId().toHexString();
    const runId = ObjectId().toHexString();
    const run = {
      id: runId,
      automation_id: automationId,
      created_at: new Date('2026-09-14T12:00:00Z'),
      member: { id: 'member-id', name: null, email: 'current@example.com' },
    };
    const stepFields = (id: string, status: RecordedRunStep['status']) => ({
      id,
      automation_action_revision_id: `${id}-revision`,
      created_at: new Date('2026-09-14T12:00:00Z'),
      updated_at: new Date('2026-09-14T12:00:01Z'),
      ready_at: new Date('2026-09-15T12:00:00Z'),
      started_at: status === 'pending' ? null : new Date('2026-09-15T12:00:02Z'),
      finished_at: status === 'pending' ? null : new Date('2026-09-15T12:00:03Z'),
      email_sent_at: null,
      email_delivered_at: null,
      status,
      action_id: `${id}-action`,
    });
    const step = (id: string, status: RecordedRunStep['status']): RecordedRunStep => ({
      ...stepFields(id, status),
      action_type: 'wait',
      wait_hours: 24,
    });
    const createHistoryApi = (steps: RecordedRunStep[], overrides: Partial<Repository> = {}) => {
      let inTransaction = false;
      const transactional =
        <ArgsT extends unknown[], ReturnT>(fn: (...args: ArgsT) => ReturnT) =>
        (...args: ArgsT) => {
          assert.ok(inTransaction, 'expected a query inside the transaction');
          return fn(...args);
        };
      const findRunWithMember = vi.fn<Repository['findRunWithMember']>(
        transactional((_, automation, id) =>
          automation === automationId && id === runId ? run : null,
        ),
      );
      const loadRecordedRunSteps = vi.fn<Repository['loadRecordedRunSteps']>(
        transactional(() => steps),
      );
      const transactionStarted = vi.fn();
      const withTransaction: Repository['withTransaction'] = async (fn) => {
        transactionStarted();
        inTransaction = true;
        try {
          return await fn(fakeConnection);
        } finally {
          inTransaction = false;
        }
      };
      const api = createApi({
        repository: createTestAutomationsRepository2({
          automationExists: (_, id) => id === automationId,
          findRunWithMember,
          loadRecordedRunSteps,
          withTransaction,
          ...overrides,
        }),
      });
      return { api, findRunWithMember, loadRecordedRunSteps, transactionStarted };
    };

    it('returns the run, current member and recorded steps in repository order', async function () {
      const email: RecordedRunStep = {
        ...stepFields('b', 'finished'),
        email_sent_at: new Date('2026-09-15T12:00:04Z'),
        email_delivered_at: new Date('2026-09-15T12:00:05Z'),
        action_id: 'email-action',
        action_type: 'send_email',
        email_subject: 'Hello',
        email_lexical: '',
      };
      const { api, findRunWithMember, loadRecordedRunSteps, transactionStarted } = createHistoryApi(
        [email, step('a', 'pending')],
      );

      await expect(api.readRunHistory(automationId, runId)).resolves.toStrictEqual({
        id: runId,
        automation_id: automationId,
        created_at: '2026-09-14T12:00:00.000Z',
        member: run.member,
        status: 'in_progress',
        failed: false,
        steps: [
          {
            id: 'b',
            automation_action_revision_id: 'b-revision',
            created_at: '2026-09-14T12:00:00.000Z',
            updated_at: '2026-09-14T12:00:01.000Z',
            ready_at: '2026-09-15T12:00:00.000Z',
            started_at: '2026-09-15T12:00:02.000Z',
            finished_at: '2026-09-15T12:00:03.000Z',
            email_sent_at: '2026-09-15T12:00:04.000Z',
            email_delivered_at: '2026-09-15T12:00:05.000Z',
            status: 'finished',
            action: {
              id: 'email-action',
              type: 'send_email',
              data: { email_subject: 'Hello', email_lexical: '' },
            },
          },
          {
            id: 'a',
            automation_action_revision_id: 'a-revision',
            created_at: '2026-09-14T12:00:00.000Z',
            updated_at: '2026-09-14T12:00:01.000Z',
            ready_at: '2026-09-15T12:00:00.000Z',
            started_at: null,
            finished_at: null,
            email_sent_at: null,
            email_delivered_at: null,
            status: 'pending',
            action: { id: 'a-action', type: 'wait', data: { wait_hours: 24 } },
          },
        ],
      });
      expect(transactionStarted).toHaveBeenCalledOnce();
      expect(findRunWithMember).toHaveBeenCalledExactlyOnceWith(
        fakeConnection,
        automationId,
        runId,
      );
      expect(loadRecordedRunSteps).toHaveBeenCalledExactlyOnceWith(
        fakeConnection,
        automationId,
        runId,
      );
    });

    it('returns a null member unchanged', async function () {
      const { api } = createHistoryApi([step('a', 'finished')], {
        findRunWithMember: () => ({ ...run, member: null }),
      });

      expect((await api.readRunHistory(automationId, runId)).member).toBeNull();
    });

    it.each<[string, RecordedRunStep['status'][], AutomationRunHistory['status'], boolean]>([
      ['all finished', ['finished', 'finished'], 'completed', false],
      ['an early exit', ['finished', 'member unsubscribed'], 'exited_early', false],
      ['a failure', ['failed', 'finished'], 'exited_early', true],
      ['a pending step after a failure', ['failed', 'pending'], 'in_progress', false],
      ['a failure after a pending step', ['pending', 'failed'], 'in_progress', false],
      ['an exit after a pending step', ['pending', 'automation disabled'], 'in_progress', false],
    ])('classifies %s', async function (_, statuses, status, failed) {
      const { api } = createHistoryApi(statuses.map((s, i) => step(String(i), s)));

      const history = await api.readRunHistory(automationId, runId);
      expect(history.status).toBe(status);
      expect(history.failed).toBe(failed);
      expect(history.steps.map((recorded) => recorded.status)).toEqual(statuses);
    });

    it('rejects a missing automation before reading the run', async function () {
      const { api, transactionStarted } = createHistoryApi([step('a', 'finished')]);

      await expect(api.readRunHistory(ObjectId().toHexString(), runId)).rejects.toMatchObject({
        errorType: 'NotFoundError',
        message: 'Automation not found.',
      });
      expect(transactionStarted).not.toHaveBeenCalled();
    });

    it('rejects a missing run without reading its steps', async function () {
      const { api, loadRecordedRunSteps } = createHistoryApi([step('a', 'finished')]);

      await expect(
        api.readRunHistory(automationId, ObjectId().toHexString()),
      ).rejects.toMatchObject({
        errorType: 'NotFoundError',
        message: 'Automation run not found.',
      });
      expect(loadRecordedRunSteps).not.toHaveBeenCalled();
    });

    it('rejects a run without recorded steps', async function () {
      const { api } = createHistoryApi([]);

      await expect(api.readRunHistory(automationId, runId)).rejects.toBeInstanceOf(
        errors.InternalServerError,
      );
    });
  });

  alphabeticalDescribe('recordEmailSent', function () {
    const now = new Date('2026-01-02T03:04:05Z');
    const options = {
      automationActionRevisionId: 'revision-id',
      automationRunStepId: 'step-id',
      mailgunMessageId: 'mailgun-message-id',
      memberEmail: 'member@example.com',
      memberId: 'member-id',
      memberName: 'Test Member',
      memberUuid: '00000000-0000-4000-8000-000000000001',
      trackClicks: true,
      trackOpens: false,
    };

    let repository: ReturnType<typeof createTestAutomationsRepository2>;
    let calls: string[];

    beforeEach(function () {
      vi.useFakeTimers();
      vi.setSystemTime(now);
      calls = [];
      repository = createTestAutomationsRepository2({
        incrementEmailSentCount: vi.fn<Repository['incrementEmailSentCount']>(() => {
          calls.push('incrementEmailSentCount');
        }),
        insertEmailRecipient: vi.fn<Repository['insertEmailRecipient']>(() => {
          calls.push('insertEmailRecipient');
        }),
        withTransaction: async (fn) => {
          calls.push('begin');
          const result = await createTestAutomationsRepository2().withTransaction(fn);
          calls.push('commit');
          return result;
        },
      });
    });

    afterEach(function () {
      vi.useRealTimers();
    });

    it('counts the send before recording its recipient in one transaction', async function () {
      await createApi({ repository }).recordEmailSent(options);

      expect(calls).toEqual(['begin', 'incrementEmailSentCount', 'insertEmailRecipient', 'commit']);
      const [connection, revisionId] = vi.mocked(repository.incrementEmailSentCount).mock.calls[0];
      expect(revisionId).toBe('revision-id');
      const [insertConnection, recipient] = vi.mocked(repository.insertEmailRecipient).mock
        .calls[0];
      expect(insertConnection).toBe(connection);
      expect(recipient).toEqual({
        id: expect.any(String),
        created_at: now,
        updated_at: now,
        member_id: 'member-id',
        member_uuid: '00000000-0000-4000-8000-000000000001',
        member_email: 'member@example.com',
        member_name: 'Test Member',
        automation_action_revision_id: 'revision-id',
        automation_run_step_id: 'step-id',
        mailgun_message_id: 'mailgun-message-id',
        track_clicks: true,
        track_opens: false,
      });
      expect(ObjectId.isValid(recipient.id)).toBe(true);
    });

    it('waits for the sent count update before inserting the recipient', async function () {
      const count = Promise.withResolvers<void>();
      const countStarted = Promise.withResolvers<void>();
      vi.mocked(repository.incrementEmailSentCount).mockImplementation(() => {
        countStarted.resolve();
        return count.promise;
      });

      const pending = createApi({ repository }).recordEmailSent(options);
      try {
        await countStarted.promise;
        await vi.advanceTimersByTimeAsync(0);
        expect(repository.insertEmailRecipient).not.toHaveBeenCalled();
      } finally {
        count.resolve();
      }
      await pending;
      expect(repository.insertEmailRecipient).toHaveBeenCalledOnce();
    });

    it('records recipients without a Mailgun message ID or member name', async function () {
      const { mailgunMessageId: _mailgunMessageId, ...withoutMailgunId } = options;

      await createApi({ repository }).recordEmailSent({ ...withoutMailgunId, memberName: null });

      const recipient = vi.mocked(repository.insertEmailRecipient).mock.calls[0][1];
      expect(recipient.mailgun_message_id).toBeNull();
      expect(recipient.member_name).toBeNull();
    });

    it('rejects when the recipient cannot be recorded', async function () {
      const failure = new Error('Could not record recipient');
      vi.mocked(repository.insertEmailRecipient).mockRejectedValue(failure);

      await expect(createApi({ repository }).recordEmailSent(options)).rejects.toBe(failure);
      expect(calls).not.toContain('commit');
    });
  });

  alphabeticalDescribe('requestPoll', function () {
    it('dispatches a "start automations poll" event', function () {
      const domainEvents = { dispatch: vi.fn<(event: unknown) => unknown>() };
      const api = createApi({ domainEvents });

      api.requestPoll();

      expect(domainEvents.dispatch).toHaveBeenCalledExactlyOnceWith(
        expect.any(StartAutomationsPollEvent),
      );
    });
  });

  alphabeticalDescribe('retryStep', () => testRescheduling('retryStep'));

  alphabeticalDescribe('trackEmailClicked', function () {
    const click = {
      automationActionRevisionId: 'revision-id',
      automationRunStepId: 'step-id',
      memberId: 'member-id',
      clickedAt: new Date('2026-01-02T03:04:05Z'),
    };
    let repository: ReturnType<typeof createTestAutomationsRepository2>;

    beforeEach(function () {
      repository = createTestAutomationsRepository2({
        lockActionRevisions: noop,
        findEmailRecipientForClick: () => ({ id: 'recipient-id', clicked_at: null }),
        setEmailRecipientClickedAt: vi.fn().mockReturnValue(true),
        incrementEmailClickedCount: vi.fn(),
      });
    });

    const trackClick = () =>
      repository.withConnection((connection) =>
        createApi({ repository }).trackEmailClicked(click, { connection }),
      );

    it('records when a member first clicks an email and increases its click count', async function () {
      await trackClick();

      expect(repository.setEmailRecipientClickedAt).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        'recipient-id',
        click.clickedAt,
      );
      expect(repository.incrementEmailClickedCount).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        click.automationActionRevisionId,
      );
    });

    it('locks the email before looking up or recording its click', async function () {
      const lock = vi.spyOn(repository, 'lockActionRevisions');
      const find = vi.spyOn(repository, 'findEmailRecipientForClick');
      const save = vi.spyOn(repository, 'setEmailRecipientClickedAt');
      const increment = vi.spyOn(repository, 'incrementEmailClickedCount');

      await trackClick();

      expect(lock).toHaveBeenCalledOnce();
      for (const operation of [find, save, increment]) {
        expect(operation).toHaveBeenCalledOnce();
        expect(lock.mock.invocationCallOrder[0]).toBeLessThan(
          operation.mock.invocationCallOrder[0],
        );
      }
    });

    it('ignores clicks when no matching email has click tracking enabled', async function () {
      repository.findEmailRecipientForClick = () => undefined;

      await trackClick();

      expect(repository.setEmailRecipientClickedAt).not.toHaveBeenCalled();
      expect(repository.incrementEmailClickedCount).not.toHaveBeenCalled();
    });

    it('keeps the first click time and count when a member clicks again', async function () {
      repository.findEmailRecipientForClick = () => ({
        id: 'recipient-id',
        clicked_at: click.clickedAt,
      });

      await trackClick();

      expect(repository.setEmailRecipientClickedAt).not.toHaveBeenCalled();
      expect(repository.incrementEmailClickedCount).not.toHaveBeenCalled();
    });

    it('does not count a click already recorded by another request', async function () {
      vi.mocked(repository.setEmailRecipientClickedAt).mockReturnValue(false);

      await trackClick();

      expect(repository.incrementEmailClickedCount).not.toHaveBeenCalled();
    });

    it('reports an error when the click cannot be saved', async function () {
      const error = new Error('Could not save email click');
      vi.mocked(repository.setEmailRecipientClickedAt).mockRejectedValue(error);

      await expect(trackClick()).rejects.toBe(error);

      expect(repository.incrementEmailClickedCount).not.toHaveBeenCalled();
    });
  });

  alphabeticalDescribe('trackEmailDeliveredAndOpened', function () {
    const deliveredAt = new Date('2026-01-01T00:00:00Z');
    const openedAt = new Date('2026-01-02T00:00:00Z');

    let repository: ReturnType<typeof createTestAutomationsRepository2>;
    let api: ReturnType<typeof createApi>;

    beforeEach(function () {
      repository = createTestAutomationsRepository2({
        incrementEmailOpenedCount: vi.fn<Repository['incrementEmailOpenedCount']>(),
        lockActionRevisions: vi.fn<Repository['lockActionRevisions']>(),
        lockNotYetOpenedEmailRecipients: vi.fn<Repository['lockNotYetOpenedEmailRecipients']>(
          () => new Set(['recipient-1', 'recipient-2', 'recipient-3']),
        ),
        setEmailRecipientDeliveredAndOpenedAt:
          vi.fn<Repository['setEmailRecipientDeliveredAndOpenedAt']>(),
      });
      vi.spyOn(repository, 'withTransaction');
      api = createApi({ repository });
    });

    const track = (entries: Array<[string, AutomatedEmailRecipientTrackingData]>) =>
      api.trackEmailDeliveredAndOpened(new Map(entries));

    it('does nothing for an empty batch', async function () {
      await track([]);

      expect(repository.withTransaction).not.toHaveBeenCalled();
    });

    it('tracks deliveries and opens', async function () {
      await track([
        ['recipient-1', { automationActionRevisionId: 'revision-1', deliveredAt }],
        ['recipient-2', { automationActionRevisionId: 'revision-2', openedAt }],
        ['recipient-3', { automationActionRevisionId: 'revision-1', deliveredAt, openedAt }],
      ]);

      expect(repository.withTransaction).toHaveBeenCalledOnce();
      expect(repository.setEmailRecipientDeliveredAndOpenedAt).toHaveBeenCalledTimes(3);
      const connection = vi.mocked(repository.lockActionRevisions).mock.calls[0][0];
      expect(repository.lockNotYetOpenedEmailRecipients).toHaveBeenCalledWith(connection, [
        'recipient-2',
        'recipient-3',
      ]);
      expect(repository.setEmailRecipientDeliveredAndOpenedAt).toHaveBeenNthCalledWith(
        1,
        connection,
        'recipient-1',
        { deliveredAt, openedAt: undefined },
      );
      expect(repository.setEmailRecipientDeliveredAndOpenedAt).toHaveBeenNthCalledWith(
        2,
        connection,
        'recipient-2',
        { deliveredAt: undefined, openedAt },
      );
      expect(repository.setEmailRecipientDeliveredAndOpenedAt).toHaveBeenNthCalledWith(
        3,
        connection,
        'recipient-3',
        { deliveredAt, openedAt },
      );
      expect(repository.incrementEmailOpenedCount).toHaveBeenCalledWith(
        connection,
        'revision-1',
        1,
      );
      expect(repository.incrementEmailOpenedCount).toHaveBeenCalledWith(
        connection,
        'revision-2',
        1,
      );
    });

    it('waits for revision locks before locking recipients', async function () {
      let releaseRevisions!: () => void;
      vi.mocked(repository.lockActionRevisions).mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            releaseRevisions = resolve;
          }),
      );

      const pending = track([
        ['recipient-1', { automationActionRevisionId: 'revision-1', openedAt }],
      ]);
      try {
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
        expect(repository.lockActionRevisions).toHaveBeenCalledOnce();
        expect(repository.lockNotYetOpenedEmailRecipients).not.toHaveBeenCalled();
      } finally {
        releaseRevisions();
        await pending;
      }
      expect(repository.lockNotYetOpenedEmailRecipients).toHaveBeenCalledOnce();
    });

    it('counts first opens for each email version', async function () {
      await track([
        ['recipient-1', { automationActionRevisionId: 'revision-1', openedAt }],
        ['recipient-2', { automationActionRevisionId: 'revision-2', openedAt }],
        ['recipient-3', { automationActionRevisionId: 'revision-1', openedAt }],
      ]);

      const [connection, revisions] = vi.mocked(repository.lockActionRevisions).mock.calls[0];
      expect([...revisions]).toEqual(['revision-1', 'revision-2']);
      expect(repository.incrementEmailOpenedCount).toHaveBeenCalledTimes(2);
      expect(repository.incrementEmailOpenedCount).toHaveBeenCalledWith(
        connection,
        'revision-1',
        2,
      );
      expect(repository.incrementEmailOpenedCount).toHaveBeenCalledWith(
        connection,
        'revision-2',
        1,
      );
    });

    it('does not count already-opened or unknown recipients', async function () {
      vi.mocked(repository.lockNotYetOpenedEmailRecipients).mockReturnValue(new Set());

      await track([
        ['already-opened', { automationActionRevisionId: 'revision-1', openedAt }],
        ['unknown', { automationActionRevisionId: 'revision-2', openedAt }],
      ]);

      expect(repository.setEmailRecipientDeliveredAndOpenedAt).toHaveBeenCalledTimes(2);
      expect(repository.incrementEmailOpenedCount).not.toHaveBeenCalled();
    });

    it('does not count deliveries as opens', async function () {
      await track([['recipient-1', { automationActionRevisionId: 'revision-1', deliveredAt }]]);

      expect(repository.incrementEmailOpenedCount).not.toHaveBeenCalled();
    });

    it('does not lock delivery-only events', async function () {
      await track([['recipient-1', { automationActionRevisionId: 'revision-1', deliveredAt }]]);

      expect([...vi.mocked(repository.lockActionRevisions).mock.calls[0][1]]).toEqual([]);
      expect(repository.lockNotYetOpenedEmailRecipients).toHaveBeenCalledWith(
        expect.anything(),
        [],
      );
    });

    it('passes events without timestamps to the repository without counting opens', async function () {
      await track([['recipient-1', { automationActionRevisionId: 'revision-1' }]]);

      expect(repository.setEmailRecipientDeliveredAndOpenedAt).toHaveBeenCalledWith(
        expect.anything(),
        'recipient-1',
        { deliveredAt: undefined, openedAt: undefined },
      );
      expect(repository.incrementEmailOpenedCount).not.toHaveBeenCalled();
    });
  });
});
