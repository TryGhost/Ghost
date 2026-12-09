import ObjectId from 'bson-objectid';
import assert from 'node:assert/strict';
import { noop } from 'lodash';
import { createAutomationsApi2 } from '../../../../../core/server/services/automations/automations-api-2';
import type {
  AutomationsRepository2,
  AutomatedEmailRecipientTrackingData,
  RunStepToInsert,
  RunToInsert,
} from '../../../../../core/server/services/automations/automations-repository-2';
import { StartAutomationsPollEvent } from '../../../../../core/server/services/automations/events/start-automations-poll-event';
import {
  createTestAutomationsRepository2,
  type TestAutomationsRepositoryConnection,
} from './test-automations-repository-2';
import { alphabeticalDescribe } from '../../../../utils/alphabetical-describe';

type Repository = AutomationsRepository2<TestAutomationsRepositoryConnection>;

describe('automations API', function () {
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
      fakeWaitHoursMultiplier: null,
      labs: createFakeLabs(true),
      repository: createTestAutomationsRepository2(),
      ...overrides,
    });

  const testRescheduling = (method: 'deferStep' | 'retryStep', expectedAttempts?: number) => {
    const step = { id: 'step-id', locked_by: 'lock-id', step_attempts: 3 };
    const readyAt = new Date('2026-01-02T03:04:05Z');

    it.each([true, false])(
      'handles an active step when the update returns %s',
      async function (updated) {
        const updateLockedRunSteps = vi.fn<Repository['updateLockedRunSteps']>(() =>
          Number(updated),
        );
        const repository = createTestAutomationsRepository2({
          isAutomationActiveForRunStep: (_, id) => id === step.id,
          updateLockedRunSteps,
        });
        const api = createApi({ repository });

        await expect(api[method](step, readyAt)).resolves.toBe(
          method === 'retryStep' ? updated : undefined,
        );

        expect(updateLockedRunSteps).toHaveBeenCalledExactlyOnceWith(expect.anything(), [step], {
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
      const updateLockedRunSteps = vi.fn<Repository['updateLockedRunSteps']>(() => 1);
      const repository = createTestAutomationsRepository2({
        isAutomationActiveForRunStep: () => false,
        updateLockedRunSteps,
      });
      const api = createApi({ repository });

      await expect(api[method](step, readyAt)).resolves.toBe(
        method === 'retryStep' ? false : undefined,
      );
      expect(updateLockedRunSteps).toHaveBeenCalledExactlyOnceWith(expect.anything(), [step], {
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

  alphabeticalDescribe('deferStep', () => testRescheduling('deferStep', 2));

  alphabeticalDescribe('finishStepsAndEnqueueNext', function () {
    const now = new Date('2026-01-02T03:04:05Z');
    const HOUR_MS = 60 * 60 * 1000;
    const buildStep = (id: string, actionId: string, priority: number) => ({
      id,
      locked_by: 'lock-id',
      action_id: actionId,
      automation_run_id: `run-for-${id}`,
      priority,
    });

    let calls: string[];

    beforeEach(function () {
      vi.useFakeTimers();
      vi.setSystemTime(now);
      calls = [];
    });

    afterEach(function () {
      vi.useRealTimers();
    });

    const createRepository = ({
      ownedIds,
      nextActions,
    }: {
      ownedIds: string[];
      nextActions: ReadonlyMap<string, Awaited<ReturnType<Repository['findNextActionRevision']>>>;
    }) =>
      createTestAutomationsRepository2({
        lockOwnedRunSteps: vi.fn<Repository['lockOwnedRunSteps']>((_, steps) => {
          calls.push(`lockOwnedRunSteps ${steps.map((step) => step.id).join(',')}`);
          return new Set(ownedIds);
        }),
        updateLockedRunSteps: vi.fn<Repository['updateLockedRunSteps']>((_, steps) => {
          calls.push(`updateLockedRunSteps ${steps.map((step) => step.id).join(',')}`);
          return steps.length;
        }),
        findNextActionRevision: vi.fn<Repository['findNextActionRevision']>((_, actionId) => {
          calls.push(`findNextActionRevision ${actionId}`);
          return nextActions.get(actionId) ?? null;
        }),
        insertRunSteps: vi.fn<Repository['insertRunSteps']>(() => {
          calls.push('insertRunSteps');
        }),
        withTransaction: async (fn) => {
          calls.push('begin');
          const result = await createTestAutomationsRepository2().withTransaction(fn);
          calls.push('commit');
          return result;
        },
      });

    it('finishes owned steps and enqueues their next steps, each with its own priority', async function () {
      const steps = [
        buildStep('step-1', 'wait-action', 10),
        buildStep('step-2', 'email-action', 20),
        buildStep('step-3', 'wait-action', 30),
        buildStep('step-4', 'last-action', 10),
      ];
      const repository = createRepository({
        ownedIds: ['step-1', 'step-2', 'step-3', 'step-4'],
        nextActions: new Map([
          [
            'wait-action',
            {
              action_id: 'email-action',
              automation_action_revision_id: 'email-revision',
              type: 'send_email',
            },
          ],
          [
            'email-action',
            {
              action_id: 'wait-action-2',
              automation_action_revision_id: 'wait-revision',
              type: 'wait',
              wait_hours: 3,
            },
          ],
        ]),
      });

      const result = await createApi({
        repository,
        fakeWaitHoursMultiplier: 1000,
      }).finishStepsAndEnqueueNext(steps);

      const waitReadyAt = new Date(now.getTime() + 3 * 1000);
      expect(result).toEqual(
        new Map([
          ['step-1', now],
          ['step-2', waitReadyAt],
          ['step-3', now],
          ['step-4', null],
        ]),
      );
      expect(calls).toEqual([
        'begin',
        'lockOwnedRunSteps step-1,step-2,step-3,step-4',
        'updateLockedRunSteps step-1,step-2,step-3,step-4',
        'findNextActionRevision wait-action',
        'findNextActionRevision email-action',
        'findNextActionRevision last-action',
        'insertRunSteps',
        'commit',
      ]);
      expect(vi.mocked(repository.updateLockedRunSteps).mock.calls[0][2]).toStrictEqual({
        status: 'finished',
        finished_at: now,
        updated_at: now,
      });
      const inserted = vi.mocked(repository.insertRunSteps).mock.calls[0][1];
      expect(inserted).toEqual([
        {
          id: expect.any(String),
          created_at: now,
          updated_at: now,
          automation_run_id: 'run-for-step-1',
          automation_action_revision_id: 'email-revision',
          ready_at: now,
          priority: 10,
        },
        {
          id: expect.any(String),
          created_at: now,
          updated_at: now,
          automation_run_id: 'run-for-step-2',
          automation_action_revision_id: 'wait-revision',
          ready_at: waitReadyAt,
          priority: 20,
        },
        {
          id: expect.any(String),
          created_at: now,
          updated_at: now,
          automation_run_id: 'run-for-step-3',
          automation_action_revision_id: 'email-revision',
          ready_at: now,
          priority: 30,
        },
      ]);
      expect(inserted.every((step) => ObjectId.isValid(step.id))).toBe(true);
    });

    it('uses real hours for waits without a fake multiplier', async function () {
      const repository = createRepository({
        ownedIds: ['step-1'],
        nextActions: new Map([
          [
            'email-action',
            {
              action_id: 'wait-action',
              automation_action_revision_id: 'wait-revision',
              type: 'wait',
              wait_hours: 2,
            },
          ],
        ]),
      });

      const result = await createApi({ repository }).finishStepsAndEnqueueNext([
        buildStep('step-1', 'email-action', 10),
      ]);

      expect(result.get('step-1')).toEqual(new Date(now.getTime() + 2 * HOUR_MS));
    });

    it('neither finishes nor enqueues steps another runner has reclaimed', async function () {
      const repository = createRepository({
        ownedIds: ['step-2'],
        nextActions: new Map([
          [
            'wait-action',
            {
              action_id: 'email-action',
              automation_action_revision_id: 'email-revision',
              type: 'send_email',
            },
          ],
        ]),
      });

      const result = await createApi({ repository }).finishStepsAndEnqueueNext([
        buildStep('step-1', 'wait-action', 10),
        buildStep('step-2', 'wait-action', 10),
      ]);

      expect(result).toEqual(new Map([['step-2', now]]));
      expect(vi.mocked(repository.updateLockedRunSteps).mock.calls[0][1]).toEqual([
        buildStep('step-2', 'wait-action', 10),
      ]);
      expect(
        vi.mocked(repository.insertRunSteps).mock.calls[0][1].map((step) => step.automation_run_id),
      ).toEqual(['run-for-step-2']);
    });

    it('does nothing for no steps', async function () {
      const repository = createRepository({ ownedIds: [], nextActions: new Map() });

      await expect(createApi({ repository }).finishStepsAndEnqueueNext([])).resolves.toEqual(
        new Map(),
      );
      expect(calls).toEqual([]);
    });

    it('rejects without committing when the next steps cannot be enqueued', async function () {
      const failure = new Error('Could not enqueue');
      const repository = createRepository({
        ownedIds: ['step-1'],
        nextActions: new Map([
          [
            'wait-action',
            {
              action_id: 'email-action',
              automation_action_revision_id: 'email-revision',
              type: 'send_email',
            },
          ],
        ]),
      });
      vi.mocked(repository.insertRunSteps).mockRejectedValue(failure);

      await expect(
        createApi({ repository }).finishStepsAndEnqueueNext([
          buildStep('step-1', 'wait-action', 10),
        ]),
      ).rejects.toBe(failure);
      expect(calls).not.toContain('commit');
    });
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
        const updateLockedRunSteps = vi.fn<Repository['updateLockedRunSteps']>(() =>
          Number(updated),
        );
        const repository = createTestAutomationsRepository2({ updateLockedRunSteps });

        await expect(
          createApi({ repository }).markStepTerminal(step, 'member unsubscribed'),
        ).resolves.toBe(updated);

        expect(updateLockedRunSteps).toHaveBeenCalledOnce();
        const [, lockedSteps, changes] = updateLockedRunSteps.mock.calls[0];
        expect(lockedSteps).toEqual([step]);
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

  alphabeticalDescribe('recordEmailsSent', function () {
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
        incrementEmailSentCount: vi.fn<Repository['incrementEmailSentCount']>(
          (_, revisionId, count) => {
            calls.push(`incrementEmailSentCount ${revisionId} ${count}`);
          },
        ),
        insertEmailRecipients: vi.fn<Repository['insertEmailRecipients']>(() => {
          calls.push('insertEmailRecipients');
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
      await createApi({ repository }).recordEmailsSent([options]);

      expect(calls).toEqual([
        'begin',
        'incrementEmailSentCount revision-id 1',
        'insertEmailRecipients',
        'commit',
      ]);
      const [connection] = vi.mocked(repository.incrementEmailSentCount).mock.calls[0];
      const [insertConnection, recipients] = vi.mocked(repository.insertEmailRecipients).mock
        .calls[0];
      expect(insertConnection).toBe(connection);
      expect(recipients).toEqual([
        {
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
        },
      ]);
      expect(ObjectId.isValid(recipients[0].id)).toBe(true);
    });

    it('counts each revision once, in ID order, then records every recipient together', async function () {
      const sent = [
        { ...options, automationActionRevisionId: 'revision-b', automationRunStepId: 'step-1' },
        { ...options, automationActionRevisionId: 'revision-a', automationRunStepId: 'step-2' },
        { ...options, automationActionRevisionId: 'revision-b', automationRunStepId: 'step-3' },
      ];

      await createApi({ repository }).recordEmailsSent(sent);

      expect(calls).toEqual([
        'begin',
        'incrementEmailSentCount revision-a 1',
        'incrementEmailSentCount revision-b 2',
        'insertEmailRecipients',
        'commit',
      ]);
      const recipients = vi.mocked(repository.insertEmailRecipients).mock.calls[0][1];
      expect(
        recipients.map((recipient) => [
          recipient.automation_run_step_id,
          recipient.automation_action_revision_id,
        ]),
      ).toEqual([
        ['step-1', 'revision-b'],
        ['step-2', 'revision-a'],
        ['step-3', 'revision-b'],
      ]);
      expect(new Set(recipients.map((recipient) => recipient.id)).size).toBe(3);
    });

    it('does nothing when nothing was sent', async function () {
      await createApi({ repository }).recordEmailsSent([]);

      expect(calls).toEqual([]);
    });

    it('waits for the sent count update before inserting the recipients', async function () {
      const count = Promise.withResolvers<void>();
      const countStarted = Promise.withResolvers<void>();
      vi.mocked(repository.incrementEmailSentCount).mockImplementation(() => {
        countStarted.resolve();
        return count.promise;
      });

      const pending = createApi({ repository }).recordEmailsSent([options]);
      try {
        await countStarted.promise;
        await vi.advanceTimersByTimeAsync(0);
        expect(repository.insertEmailRecipients).not.toHaveBeenCalled();
      } finally {
        count.resolve();
      }
      await pending;
      expect(repository.insertEmailRecipients).toHaveBeenCalledOnce();
    });

    it('records recipients without a Mailgun message ID or member name', async function () {
      const { mailgunMessageId: _mailgunMessageId, ...withoutMailgunId } = options;

      await createApi({ repository }).recordEmailsSent([{ ...withoutMailgunId, memberName: null }]);

      const [recipient] = vi.mocked(repository.insertEmailRecipients).mock.calls[0][1];
      expect(recipient).not.toHaveProperty('mailgun_message_id');
      expect(recipient.member_name).toBeNull();
    });

    it('rejects when the recipients cannot be recorded', async function () {
      const failure = new Error('Could not record recipient');
      vi.mocked(repository.insertEmailRecipients).mockRejectedValue(failure);

      await expect(createApi({ repository }).recordEmailsSent([options])).rejects.toBe(failure);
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
