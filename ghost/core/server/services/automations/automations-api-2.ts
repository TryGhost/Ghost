import type DomainEvents from '@tryghost/domain-events';
import errors from '@tryghost/errors';
import logging from '@tryghost/logging';
import tpl from '@tryghost/tpl';
import ObjectId from 'bson-objectid';
import { randomUUID } from 'node:crypto';
import type { ReadonlyDeep } from 'type-fest';
import type UrlUtils from '@tryghost/url-utils';
import { z } from 'zod';
import { AutoFillingMap } from '#support/collections';
import { toDatabaseDate } from '#support/database';
import { MEMBER_WELCOME_EMAIL_SLUGS } from '../member-welcome-emails/constants';
import { buildAutomation, buildAutomationSummary } from './automation-detail';
import { entryDate, getEntryStatsWindow, parseEntryStatsOptions } from './automation-entry-stats';
import { replaceAutomationGraph } from './automation-graph';
import {
  browseMemberSearch,
  normalizeMemberSearch,
  searchCursorScope,
} from './automation-member-search';
import { decodeRunCursor, encodeRunCursor, type RunCursorScope } from './automation-run-cursor';
import type { AutomationStepTerminalStatus } from './automation-step-status';
import { validateAutomationData, validateTriggerReferences } from './automation-validation';
import type {
  AutomationRunHistory,
  AutomationStepToRun,
  AutomationSummary,
  Page,
} from './automations-repository';
import type {
  AutomationsRepository2,
  AutomatedEmailRecipientTrackingData,
  AutomationRow,
  ClaimedStep,
  EmailRecipientToInsert,
  LockedRunStep,
  RecordEmailSentOptions,
  RecordedRunStep,
  RunStepToInsert,
  RunToInsert,
  TrackEmailClickedOptions,
} from './automations-repository-2';
import type { AddAutomationData, EditAutomationData } from './automations-schemas';
import { AUTOMATION_RUN_STEP_PRIORITY_HIGH, AUTOMATION_RUN_STEP_PRIORITY_LOW } from './constants';
import { StartAutomationsPollEvent } from './events/start-automations-poll-event';
import { getStaleLockCutoff } from './stale-lock-cutoff';
import {
  EMPTY_AUTOMATION_STATS,
  fetchAutomationPerformanceStats,
  fetchAutomationRuns,
  fetchAutomationStats,
  type TinybirdClient,
} from './tinybird-automation-stats';
import type { AutomationTriggerRule, AutomationTriggerRuleDefinition } from './trigger-rules';
import { getReadyAtForAction } from './util/get-ready-at-for-action';

type Labs = {
  isSet(key: 'automations' | 'automationsLeadMagnets' | 'automationsSegments'): boolean;
};

type MemberStatus = 'free' | 'paid' | 'gift' | 'comped';

const RUN_PAGE_SIZE = 50;

const DEFAULT_WELCOME_EMAIL_AUTOMATIONS = [
  {
    name: 'Free member welcome flow',
    description: 'Welcome new free members after they sign up.',
    slug: MEMBER_WELCOME_EMAIL_SLUGS.free,
    triggerRule: { trigger_type: 'free_signup', scope: null, product_id: null, direction: null },
  },
  {
    name: 'Paid member welcome flow',
    description: 'Welcome new paid members after they start their subscription.',
    slug: MEMBER_WELCOME_EMAIL_SLUGS.paid,
    triggerRule: {
      trigger_type: 'paid_subscription_started',
      scope: 'any_paid_tier',
      product_id: null,
      direction: null,
    },
  },
] satisfies ReadonlyArray<{
  name: string;
  description: string;
  slug: string;
  triggerRule: AutomationTriggerRuleDefinition;
}>;

const messages = {
  automationActionNotFound: 'Automation action not found.',
  automationNotFound: 'Automation not found.',
  invalidRunHistory: 'Invalid automation run history.',
  invalidRunOrder: 'Automation run order must be one of: created_at desc, created_at asc.',
  invalidRunStatus: 'Automation run status must be one of: in_progress, completed, exited_early.',
  runNotFound: 'Automation run not found.',
  tinybirdEntriesOutsideRange: 'Tinybird returned entries outside the requested range.',
  tinybirdPerformanceStatsFailed: 'Could not load Tinybird automation performance stats.',
  tinybirdRunsFailed: 'Could not load Tinybird automation runs.',
};

const getRunHistoryStatus = (
  steps: ReadonlyArray<Pick<RecordedRunStep, 'status'>>,
): AutomationRunHistory['status'] => {
  let status: AutomationRunHistory['status'] = 'completed';
  for (const step of steps) {
    switch (step.status) {
      case 'pending':
        status = 'in_progress';
        break;
      case 'finished':
        break;
      case 'automation disabled':
      case 'failed':
      case 'member changed status':
      case 'member changed tier':
      case 'member label removed':
      case 'member unsubscribed':
        if (status !== 'in_progress') {
          status = 'exited_early';
        }
        break;
      /* v8 ignore start -- @preserve */
      default: {
        const _exhaustive: never = step.status;
        throw new errors.InternalServerError({ message: `Unhandled step status: ${_exhaustive}` });
      }
      /* v8 ignore stop -- @preserve */
    }
  }
  return status;
};

const hashEnrollment = (
  enrollment: Readonly<Pick<RunToInsert, 'automation_id' | 'member_id'>>,
): string => `${enrollment.automation_id}-${enrollment.member_id}`;

/**
 * A collection of various automations operations.
 *
 * Logic should primarily live here, not in repositories.
 *
 * NOTE: `createAutomationsApi2` will soon replace the existing automations API. See NY-1704.
 */
export const createAutomationsApi2 = <RepositoryTransaction>({
  domainEvents,
  enforceActivationLimit,
  fakeWaitHoursMultiplier,
  getActivationLimit,
  getSiteId,
  getTinybirdClient,
  graphDependencies,
  labs,
  repository,
  urlUtils,
  validateEmailLexical,
}: Readonly<{
  domainEvents: Pick<typeof DomainEvents, 'dispatch'>;
  enforceActivationLimit: (trx: RepositoryTransaction) => Promise<void>;
  fakeWaitHoursMultiplier: null | number;
  getActivationLimit: () => ((trx: RepositoryTransaction) => Promise<boolean | undefined>) | null;
  getSiteId: () => string;
  getTinybirdClient: () => TinybirdClient | null;
  graphDependencies: Parameters<typeof replaceAutomationGraph>[1];
  labs: Labs;
  repository: AutomationsRepository2<RepositoryTransaction>;
  urlUtils: Pick<UrlUtils, 'transformReadyToAbsolute'>;
  validateEmailLexical: (lexical: string) => Promise<boolean>;
}>) => {
  const ensureDefaultAutomation = async (
    trx: RepositoryTransaction,
    { triggerRule, ...defaults }: (typeof DEFAULT_WELCOME_EMAIL_AUTOMATIONS)[number],
  ): Promise<string> => {
    const id = ObjectId().toHexString();
    const now = new Date();
    const timestamp = toDatabaseDate(now);
    await repository.insertAutomationIfSlugMissing(trx, {
      ...defaults,
      id,
      status: 'inactive',
      created_at: timestamp,
      updated_at: timestamp,
    });
    const automationId = await repository.findAutomationIdBySlug(trx, defaults.slug);
    if (automationId === null) {
      throw new errors.InternalServerError({
        message: `Default automation ${defaults.slug} was missing`,
      });
    }
    if (automationId === id) {
      await repository.insertTriggerRules(trx, [
        { ...triggerRule, id: ObjectId().toHexString(), automation_id: id, created_at: now },
      ]);
    }
    return automationId;
  };

  const ensureWelcomeEmailAction = async (trx: RepositoryTransaction, automationId: string) => {
    if (await repository.automationHasAnyActions(trx, automationId)) {
      return;
    }
    await repository.lockAutomation(trx, automationId);
    const email = await repository.findFirstWelcomeEmail(trx, automationId);
    if (email === null) {
      return;
    }

    const now = new Date();
    const actionId = ObjectId().toHexString();
    await repository.insertActions(trx, [
      {
        id: actionId,
        created_at: now,
        updated_at: now,
        automation_id: automationId,
        type: 'send_email',
      },
    ]);
    await repository.insertActionRevisions(trx, [
      {
        id: ObjectId().toHexString(),
        action_id: actionId,
        created_at: toDatabaseDate(now),
        wait_hours: null,
        email_subject: email.subject,
        email_lexical: email.lexical ?? '',
        email_design_setting_id: email.email_design_setting_id,
      },
    ]);
  };

  const ensureDefaultAutomations = async (trx: RepositoryTransaction) => {
    const wouldExceedLimit = getActivationLimit();
    let candidates: string[] = [];
    if (wouldExceedLimit) {
      await repository.lockAutomationChanges(trx);
      candidates = await repository.findConvertibleActiveWelcomeAutomationIds(
        trx,
        DEFAULT_WELCOME_EMAIL_AUTOMATIONS.map(({ slug }) => slug),
      );
      await repository.setAutomationStatuses(trx, candidates, 'inactive');
    }

    for (const defaults of DEFAULT_WELCOME_EMAIL_AUTOMATIONS) {
      const automationId = await ensureDefaultAutomation(trx, defaults);
      await ensureWelcomeEmailAction(trx, automationId);
      if (wouldExceedLimit && candidates.includes(automationId) && !(await wouldExceedLimit(trx))) {
        await repository.setAutomationStatuses(trx, [automationId], 'active');
      }
    }
  };

  const loadBrowsePage = async (): Promise<Page<AutomationSummary>> => {
    await repository.withTransaction(ensureDefaultAutomations);
    return await repository.withTransaction(async (trx) => {
      const data = (await repository.loadAutomations(trx)).map(buildAutomationSummary);
      return {
        data,
        meta: {
          pagination: {
            page: 1,
            pages: 1,
            limit: 'all',
            total: data.length,
            prev: null,
            next: null,
          },
        },
      };
    });
  };

  const assertAutomationExists = async (automationId: string): Promise<void> => {
    const exists = await repository.withConnection((connection) =>
      repository.automationExists(connection, automationId),
    );
    if (!exists) {
      throw new errors.NotFoundError({ message: messages.automationNotFound });
    }
  };

  const getRulesByAutomation = async (
    trx: RepositoryTransaction,
    steps: ReadonlyArray<ClaimedStep>,
  ) => {
    const automationIds = [...new Set(steps.map((step) => step.automation_id))];
    const result = new AutoFillingMap<string, AutomationTriggerRule[]>(() => []);
    for (const rule of await repository.getTriggerRulesForAutomations(trx, automationIds)) {
      result.get(rule.automation_id).push(rule);
    }
    return result;
  };

  const requestPoll = (): void => {
    domainEvents.dispatch(StartAutomationsPollEvent.create());
  };

  const rescheduleStep = async (
    step: LockedRunStep,
    readyAt: Readonly<Date>,
    attempts?: number,
  ): Promise<boolean> =>
    await repository.withTransaction(async (trx) => {
      const active = await repository.isAutomationActiveForRunStep(trx, step.id);
      const now = new Date();
      const updated = await repository.updateLockedRunStep(
        trx,
        step,
        active
          ? {
              status: 'pending',
              started_at: null,
              finished_at: null,
              ready_at: readyAt,
              updated_at: now,
              step_attempts: attempts,
            }
          : { status: 'automation disabled', finished_at: now, updated_at: now },
      );
      return active && updated;
    });

  return {
    add: async (data: AddAutomationData) => {
      await validateAutomationData(data, validateEmailLexical);

      return await repository.withTransaction(async (trx) => {
        await repository.lockAutomationChanges(trx);
        switch (data.status) {
          case 'active':
            await enforceActivationLimit(trx);
            break;
          case 'inactive':
          case 'archived':
            break;
          default: {
            const _exhaustive: never = data.status;
            throw new errors.InternalServerError({
              message: `Unexpected automation status: ${_exhaustive}`,
            });
          }
        }

        const tierIds = [
          ...new Set(
            data.trigger_rules.flatMap((rule) => (rule.product_id ? [rule.product_id] : [])),
          ),
        ];
        if (tierIds.length > 0) {
          const lockedTierIds = await repository.lockPaidTiers(trx, tierIds, 'active');
          if (lockedTierIds.length !== tierIds.length) {
            throw new errors.ValidationError({
              message: 'Trigger tiers must all be active paid tiers.',
              property: 'trigger_rules',
            });
          }
        }
        await validateTriggerReferences(repository, trx, data.trigger_rules);

        const now = new Date();
        const timestamp = toDatabaseDate(now);
        const automation: AutomationRow = {
          id: ObjectId().toHexString(),
          slug: null,
          name: data.name,
          description: data.description,
          status: data.status,
          created_at: timestamp,
          updated_at: timestamp,
        };
        await repository.insertAutomation(trx, automation);
        await repository.insertTriggerRules(
          trx,
          data.trigger_rules.map((rule) => ({
            ...rule,
            id: ObjectId().toHexString(),
            automation_id: automation.id,
            created_at: now,
          })),
        );
        await replaceAutomationGraph(repository, graphDependencies, trx, automation.id, data);
        return await buildAutomation(repository, urlUtils, trx, automation);
      });
    },

    browse: async () => {
      const client = getTinybirdClient();
      const [page, stats] = await Promise.all([
        loadBrowsePage(),
        client ? fetchAutomationStats(client) : null,
      ]);
      if (stats === null) {
        return page;
      }
      return {
        ...page,
        data: page.data.map((automation) => ({
          ...automation,
          stats: stats.get(automation.id) ?? { ...EMPTY_AUTOMATION_STATS },
        })),
      };
    },

    browseActionLinks: async (automationId: string, actionId: string) => {
      const links = await repository.withConnection(async (connection) => {
        if (!(await repository.automationHasAction(connection, automationId, actionId))) {
          return null;
        }
        return await repository.getActionLinks(connection, actionId);
      });
      if (!links) {
        throw new errors.NotFoundError({ message: messages.automationActionNotFound });
      }
      return links.map((link) => ({
        ...link,
        url: urlUtils.transformReadyToAbsolute(link.url),
      }));
    },

    browseRuns: async (automationId: string, options: Record<string, unknown> = {}) => {
      const { status, order, cursor } = options;
      const query = normalizeMemberSearch(options.search);
      const { window: entryWindow, timezone } = parseEntryStatsOptions(query ? {} : options);
      const parsedStatus = z
        .enum(['in_progress', 'completed', 'exited_early'])
        .optional()
        .safeParse(query ? undefined : status);
      if (!parsedStatus.success) {
        throw new errors.ValidationError({ message: messages.invalidRunStatus });
      }
      const parsedOrder = z.enum(['created_at desc', 'created_at asc']).optional().safeParse(order);
      if (!parsedOrder.success) {
        throw new errors.ValidationError({ message: messages.invalidRunOrder });
      }
      const requestedScope: RunCursorScope = {
        automation_id: automationId,
        date_from: entryWindow?.date_from ?? null,
        date_to: entryWindow?.date_to ?? null,
        timezone,
        status: parsedStatus.data ?? null,
        direction: parsedOrder.data === 'created_at asc' ? 'asc' : 'desc',
      };
      const searchScope = query ? searchCursorScope(requestedScope, getSiteId(), query) : undefined;
      const continuation =
        cursor === undefined
          ? undefined
          : decodeRunCursor(cursor, searchScope ?? requestedScope, {
              preserveEndDate: !query && options.date_to === undefined,
            });
      const scope = continuation?.scope ?? requestedScope;
      await assertAutomationExists(automationId);
      const client = getTinybirdClient();
      if (!client) {
        throw new errors.InternalServerError({ message: messages.tinybirdRunsFailed });
      }

      const getRunMembers = (runIds: readonly string[], search?: string) =>
        repository.withConnection((connection) =>
          repository.getRunMembers(connection, automationId, runIds, search),
        );

      if (searchScope) {
        return await browseMemberSearch(
          {
            probeMemberSearch: () =>
              repository.withConnection((connection) =>
                repository.probeMemberSearch(connection, automationId, query),
              ),
            getRunMembers,
          },
          client,
          searchScope,
          query,
          continuation?.position,
        );
      }

      const rows = await fetchAutomationRuns(client, automationId, {
        status: parsedStatus.data,
        direction: scope.direction,
        limit: RUN_PAGE_SIZE + 1,
        timezone,
        dateFrom: scope.date_from ?? undefined,
        dateTo: scope.date_to ?? undefined,
        after: continuation?.position,
      });
      if (rows === null) {
        throw new errors.InternalServerError({ message: messages.tinybirdRunsFailed });
      }
      const runs = rows.slice(0, RUN_PAGE_SIZE);
      const lastRun = runs.at(-1);
      const nextCursor =
        rows.length > RUN_PAGE_SIZE && lastRun ? encodeRunCursor(scope, lastRun) : null;
      const members = await getRunMembers(runs.map((run) => run.id));
      return {
        data: runs.map((run) => ({ ...run, member: members.get(run.id) ?? null })),
        meta: { pagination: { limit: RUN_PAGE_SIZE, next_cursor: nextCursor } },
      };
    },

    deferStep: async (
      step: LockedRunStep & { step_attempts: number },
      readyAt: Readonly<Date>,
    ): Promise<void> => {
      await rescheduleStep(step, readyAt, step.step_attempts - 1);
    },

    edit: async (automationId: string, data: EditAutomationData) => {
      if (data.actions !== undefined) {
        await validateAutomationData(data, validateEmailLexical);
      }

      return await repository.withTransaction(async (trx) => {
        await repository.lockAutomationChanges(trx);
        const automation = await repository.loadAutomation(trx, automationId);
        if (!automation) {
          throw new errors.NotFoundError({ message: tpl(messages.automationNotFound) });
        }

        if (data.status === 'active' && getActivationLimit()) {
          const addsFirstGraph =
            automation.status === 'active' &&
            (data.actions?.length ?? 0) > 0 &&
            !(await repository.automationHasUndeletedActions(trx, automationId));
          if (automation.status !== 'active' || addsFirstGraph) {
            await enforceActivationLimit(trx);
          }
        }

        const now = new Date();
        const triggerRules = data.trigger_rules ?? [];
        const tierIds = [
          ...new Set(triggerRules.flatMap((rule) => (rule.product_id ? [rule.product_id] : []))),
        ];
        if (tierIds.length > 0) {
          const lockedTierIds = await repository.lockPaidTiers(trx, tierIds, 'any');
          if (lockedTierIds.length !== tierIds.length) {
            throw new errors.ValidationError({
              message: 'Trigger tiers must all be paid tiers.',
              property: 'trigger_rules',
            });
          }
        }

        const rulesToValidate =
          data.status === 'active' && data.trigger_rules === undefined
            ? await repository.loadTriggerRuleDefinitions(trx, automationId)
            : triggerRules;
        await validateTriggerReferences(repository, trx, rulesToValidate);

        await repository.updateAutomation(trx, automationId, {
          name: data.name ?? automation.name,
          description: data.description ?? automation.description,
          status: data.status,
          updated_at: toDatabaseDate(now),
        });
        const updatedAutomation = await repository.loadAutomation(trx, automationId);
        if (!updatedAutomation) {
          throw new errors.InternalServerError({
            message: `Updated automation "${automationId}" could not be loaded.`,
          });
        }

        if (data.trigger_rules !== undefined) {
          await repository.deleteTriggerRules(trx, automationId);
          await repository.insertTriggerRules(
            trx,
            triggerRules.map((rule) => ({
              ...rule,
              id: ObjectId().toHexString(),
              automation_id: automationId,
              created_at: now,
            })),
          );
        }

        if (data.actions !== undefined) {
          await replaceAutomationGraph(repository, graphDependencies, trx, automationId, data);
        }

        switch (updatedAutomation.status) {
          case 'active':
            break;
          case 'inactive':
          case 'archived':
            await repository.cancelPendingSteps(trx, automationId, now, getStaleLockCutoff(now));
            break;
          default: {
            const _exhaustive: never = updatedAutomation.status;
            throw new errors.InternalServerError({
              message: `Unexpected automation status: ${_exhaustive}`,
            });
          }
        }

        return await buildAutomation(repository, urlUtils, trx, updatedAutomation);
      });
    },

    fetchAndLockSteps: async (
      limit: number,
    ): Promise<{ steps: AutomationStepToRun[]; nextStepReadyAt: Date | null }> =>
      await repository.withTransaction(async (trx) => {
        // Two things make this tricky:
        //
        // - We want to do row-level locking, so multiple calls don't step on each other.
        // - We can't `UPDATE` a fixed number of rows.
        //
        // To get around these problems, here's what we do:
        //
        // 1. Select up to `limit` candidate rows.
        // 2. Try to lock those rows.
        // 3. Select any rows we successfully locked.

        const now = new Date();
        const staleLockCutoff = getStaleLockCutoff(now);

        // 1. Select up to `limit` candidate rows.
        const candidateIds = await repository.findReadyStepIds(trx, {
          limit,
          now,
          staleLockCutoff,
        });
        if (!candidateIds.length) {
          return {
            steps: [],
            nextStepReadyAt: await repository.findNextPendingReadyAt(trx, staleLockCutoff),
          };
        }

        // 2. Try to lock those rows.
        // Another runner can claim or reschedule candidates before the guarded update.
        const lockId = randomUUID();
        await repository.lockReadySteps(trx, { candidateIds, lockId, now, staleLockCutoff });

        // 3. Select any rows we successfully locked.
        const steps = await repository.loadLockedSteps(trx, candidateIds, lockId);
        const rulesByAutomation = await getRulesByAutomation(trx, steps);
        return {
          steps: steps.map((step) => ({
            ...step,
            automation_trigger_rules: rulesByAutomation.get(step.automation_id),
          })),
          nextStepReadyAt: await repository.findNextPendingReadyAt(trx, staleLockCutoff),
        };
      }),

    finishStepAndEnqueueNext: async (
      step: LockedRunStep &
        Readonly<{ automation_run_id: string; action_id: string; priority: number }>,
    ): Promise<Date | null> =>
      await repository.withTransaction(async (trx) => {
        const finishedAt = new Date();
        const didFinish = await repository.updateLockedRunStep(trx, step, {
          status: 'finished',
          finished_at: finishedAt,
          updated_at: finishedAt,
        });
        if (!didFinish) {
          return null;
        }

        const next = await repository.findNextActionRevision(
          trx,
          step.action_id,
          step.automation_run_id,
        );
        if (!next) {
          return null;
        }

        const now = new Date();
        const nextReadyAt = getReadyAtForAction(next, now, fakeWaitHoursMultiplier);

        await repository.insertRunSteps(trx, [
          {
            id: ObjectId().toHexString(),
            created_at: now,
            updated_at: now,
            automation_run_id: step.automation_run_id,
            automation_action_revision_id: next.automation_action_revision_id,
            ready_at: nextReadyAt,
            priority: step.priority,
          },
        ]);

        return nextReadyAt;
      }),

    getAutomatedEmailRecipientsByMailgunIds: (mailgunMessageIds: ReadonlyArray<string>) =>
      repository.withConnection(
        async (connection) =>
          await repository.findAutomatedEmailRecipientsByMailgunIds(connection, mailgunMessageIds),
      ),

    getMemberEnrollments: (memberId: string): Promise<string[]> =>
      repository.withConnection(
        async (connection) => await repository.getMemberEnrollments(connection, memberId),
      ),

    getNumberOfAutomations: (): Promise<number> =>
      repository.withConnection(
        async (connection) => await repository.getNumberOfAutomations(connection),
      ),

    hasActiveLabelAddedTrigger: (labelId: string): Promise<boolean> =>
      repository.withConnection(async (connection) =>
        repository.hasActiveLabelAddedTrigger(connection, labelId),
      ),

    markStepTerminal: async (
      step: LockedRunStep,
      status: AutomationStepTerminalStatus,
    ): Promise<boolean> => {
      const now = new Date();
      return await repository.withConnection((connection) =>
        repository.updateLockedRunStep(connection, step, {
          status,
          finished_at: now,
          updated_at: now,
        }),
      );
    },

    notify: async (
      event: ReadonlyDeep<
        | {
            eventName: 'membership_started';
            source: 'member' | 'admin' | 'api' | 'import' | 'system';
            memberId: string;
            memberStatus: MemberStatus;
            previousMemberStatus: MemberStatus | null;
            memberTierIds: string[];
          }
        | {
            eventName: 'paid_subscription_changed';
            source: 'member' | 'admin' | 'api' | 'import' | 'system';
            memberId: string;
            memberStatus: MemberStatus;
            previousMemberStatus: MemberStatus;
            memberTierIds: string[];
            previousMemberTierIds: string[];
          }
        | {
            eventName: 'label_added';
            labelId: string;
            memberIds: string[];
            isBulk: boolean;
          }
      >,
    ): Promise<void> => {
      const { eventName } = event;

      if (!labs.isSet('automations')) {
        return;
      }

      let priority = AUTOMATION_RUN_STEP_PRIORITY_HIGH;
      let memberIds: readonly string[];
      let findFirstActionOptions: Parameters<typeof repository.findFirstActionRevisions>[1];
      switch (eventName) {
        case 'membership_started': {
          const { source, memberId, memberStatus, memberTierIds, previousMemberStatus } = event;
          if (
            source !== 'member' ||
            memberStatus === 'comped' ||
            (memberStatus === 'paid' && previousMemberStatus === 'gift')
          ) {
            return;
          }
          memberIds = [memberId];
          findFirstActionOptions = {
            eventName,
            memberStatus: memberStatus === 'gift' ? 'paid' : memberStatus,
            memberTierIds,
          };
          break;
        }
        case 'paid_subscription_changed': {
          const { source, memberId, memberStatus, memberTierIds, previousMemberStatus } = event;
          if (source !== 'member') {
            return;
          }
          if (memberStatus === 'comped') {
            return;
          }
          const hadPaidAccess = previousMemberStatus === 'paid' || previousMemberStatus === 'gift';
          if (!hadPaidAccess) {
            return;
          }
          const lostTierAccess = event.previousMemberTierIds.some(
            (id) => !memberTierIds.includes(id),
          );
          if (!lostTierAccess) {
            return;
          }
          memberIds = [memberId];
          findFirstActionOptions = {
            eventName,
            memberStatus: memberStatus === 'gift' ? 'paid' : memberStatus,
            memberTierIds,
            previousMemberTierIds: event.previousMemberTierIds,
          };
          break;
        }
        case 'label_added':
          if (!labs.isSet('automationsLeadMagnets')) {
            return;
          }
          if (event.isBulk) {
            priority = AUTOMATION_RUN_STEP_PRIORITY_LOW;
          }
          ({ memberIds } = event);
          findFirstActionOptions = { eventName, labelId: event.labelId };
          break;
        default: {
          const _exhaustive: never = eventName;
          throw new errors.IncorrectUsageError({
            message: `Unexpected automation event: ${_exhaustive}`,
          });
        }
      }

      if (memberIds.length === 0) {
        return;
      }

      const didEnroll = await repository.withTransaction(async (trx) => {
        const members = await repository.fetchAndLockMembers(trx, memberIds);
        const firstActions = await repository.findFirstActionRevisions(trx, findFirstActionOptions);
        const priorEnrollments = await repository.findAutomationMemberEnrollments(
          trx,
          firstActions.map((action) => action.automation_id),
          members.map((member) => member.id),
        );
        const hashedEnrollments = new Set(priorEnrollments.map(hashEnrollment));

        const runsToInsert: RunToInsert[] = [];
        const stepsToInsert: RunStepToInsert[] = [];
        let skippedCount = 0;

        for (const member of members) {
          for (const firstAction of firstActions) {
            const memberId = member.id;
            const memberEmail = member.email;
            const automationId = firstAction.automation_id;

            if (
              hashedEnrollments.has(
                hashEnrollment({ automation_id: automationId, member_id: memberId }),
              )
            ) {
              skippedCount += 1;
              continue;
            }

            const now = new Date();

            const readyAt = getReadyAtForAction(firstAction, now, fakeWaitHoursMultiplier);

            const run = {
              id: ObjectId().toHexString(),
              created_at: now,
              updated_at: now,
              automation_id: automationId,
              member_id: memberId,
              member_email: memberEmail,
            };
            runsToInsert.push(run);

            const step = {
              id: ObjectId().toHexString(),
              automation_run_id: run.id,
              automation_action_revision_id: firstAction.automation_action_revision_id,
              created_at: now,
              updated_at: now,
              ready_at: readyAt,
              priority,
            };
            stepsToInsert.push(step);
          }
        }

        await repository.insertRuns(trx, runsToInsert);
        await repository.insertRunSteps(trx, stepsToInsert);

        if (skippedCount > 0) {
          logging.info(
            `Skipping ${skippedCount} automation enrollments because the members have already run those automations`,
          );
        }

        return runsToInsert.length > 0;
      });

      if (didEnroll) {
        requestPoll();
      }
    },

    read: async (automationId: string) => {
      const automation = await repository.withTransaction(async (trx) => {
        const row = await repository.loadAutomation(trx, automationId);
        return row ? await buildAutomation(repository, urlUtils, trx, row) : null;
      });

      if (!automation) {
        throw new errors.NotFoundError({ message: messages.automationNotFound });
      }

      return automation;
    },

    readPerformanceStats: async (automationId: string, options: unknown = {}) => {
      await assertAutomationExists(automationId);

      const client = getTinybirdClient();
      if (!client) {
        throw new errors.InternalServerError({
          message: messages.tinybirdPerformanceStatsFailed,
        });
      }
      const { timezone, window: requestedWindow } = parseEntryStatsOptions(options);
      const stats = await fetchAutomationPerformanceStats(client, automationId, {
        timezone,
        ...(requestedWindow
          ? { dateFrom: requestedWindow.date_from, dateTo: requestedWindow.date_to }
          : {}),
      });
      if (stats === null) {
        throw new errors.InternalServerError({
          message: messages.tinybirdPerformanceStatsFailed,
        });
      }
      const returnedWindow = getEntryStatsWindow(stats.entries, timezone);
      const entryWindow = requestedWindow
        ? { ...requestedWindow, bucket: returnedWindow.bucket }
        : returnedWindow;
      if (
        stats.entries.some(({ date }) => {
          const day = entryDate(date, timezone);
          return day < entryWindow.date_from || day >= entryWindow.date_to;
        })
      ) {
        throw new errors.InternalServerError({ message: messages.tinybirdEntriesOutsideRange });
      }
      return {
        automation_id: automationId,
        ...stats,
        entry_window: entryWindow,
      };
    },

    readRunHistory: async (automationId: string, runId: string): Promise<AutomationRunHistory> => {
      await assertAutomationExists(automationId);
      const recorded = await repository.withTransaction(async (trx) => {
        const run = await repository.findRunWithMember(trx, automationId, runId);
        if (!run) {
          return null;
        }
        return { run, steps: await repository.loadRecordedRunSteps(trx, automationId, runId) };
      });
      if (!recorded) {
        throw new errors.NotFoundError({ message: messages.runNotFound });
      }
      const { run, steps } = recorded;
      if (steps.length === 0) {
        throw new errors.InternalServerError({ message: messages.invalidRunHistory });
      }
      const status = getRunHistoryStatus(steps);
      return {
        id: run.id,
        automation_id: run.automation_id,
        created_at: run.created_at.toISOString(),
        member: run.member,
        status,
        failed: status === 'exited_early' && steps.some((step) => step.status === 'failed'),
        steps: steps.map((step) => ({
          id: step.id,
          automation_action_revision_id: step.automation_action_revision_id,
          created_at: step.created_at.toISOString(),
          updated_at: step.updated_at.toISOString(),
          ready_at: step.ready_at.toISOString(),
          started_at: step.started_at?.toISOString() ?? null,
          finished_at: step.finished_at?.toISOString() ?? null,
          email_sent_at: step.email_sent_at?.toISOString() ?? null,
          email_delivered_at: step.email_delivered_at?.toISOString() ?? null,
          status: step.status,
          action:
            step.action_type === 'wait'
              ? {
                  id: step.action_id,
                  type: step.action_type,
                  data: { wait_hours: step.wait_hours },
                }
              : {
                  id: step.action_id,
                  type: step.action_type,
                  data: { email_subject: step.email_subject, email_lexical: step.email_lexical },
                },
        })),
      };
    },

    recordEmailSent: async ({
      automationActionRevisionId,
      automationRunStepId,
      mailgunMessageId,
      memberEmail,
      memberId,
      memberName,
      memberUuid,
      trackClicks,
      trackOpens,
    }: RecordEmailSentOptions): Promise<void> => {
      const now = new Date();
      const recipient: EmailRecipientToInsert = {
        id: ObjectId().toHexString(),
        created_at: now,
        updated_at: now,
        member_id: memberId,
        member_uuid: memberUuid,
        member_email: memberEmail,
        member_name: memberName,
        automation_action_revision_id: automationActionRevisionId,
        automation_run_step_id: automationRunStepId,
        ...(mailgunMessageId ? { mailgun_message_id: mailgunMessageId } : {}),
        track_clicks: trackClicks,
        track_opens: trackOpens,
      };

      await repository.withTransaction(async (trx) => {
        // Lock the revision (via this update) before the recipient insert,
        // whose foreign key would otherwise take a shared lock on it first.
        // Click and open tracking also lock revisions before recipients, so
        // a consistent order avoids deadlocks between them.
        await repository.incrementEmailSentCount(trx, automationActionRevisionId);
        await repository.insertEmailRecipient(trx, recipient);
      });
    },

    requestPoll,

    retryStep: (step: LockedRunStep, retryAt: Readonly<Date>) => rescheduleStep(step, retryAt),

    trackEmailClicked: async (
      {
        automationActionRevisionId,
        automationRunStepId,
        memberId,
        clickedAt,
      }: TrackEmailClickedOptions,
      { connection }: { connection: RepositoryTransaction },
    ): Promise<void> => {
      await repository.lockActionRevisions(connection, [automationActionRevisionId]);

      const recipient = await repository.findEmailRecipientForClick(connection, {
        automationActionRevisionId,
        automationRunStepId,
        memberId,
      });
      if (!recipient || recipient.clicked_at !== null) {
        return;
      }

      const updated = await repository.setEmailRecipientClickedAt(
        connection,
        recipient.id,
        clickedAt,
      );
      if (!updated) {
        return;
      }

      await repository.incrementEmailClickedCount(connection, automationActionRevisionId);
    },

    trackEmailDeliveredAndOpened: async (
      eventsByAutomatedEmailRecipientId: ReadonlyDeep<
        Map<string, AutomatedEmailRecipientTrackingData>
      >,
    ): Promise<void> => {
      if (eventsByAutomatedEmailRecipientId.size === 0) {
        return;
      }

      const revisionIds = new Set<string>();
      const recipientIds: string[] = [];
      for (const [
        id,
        { openedAt, automationActionRevisionId },
      ] of eventsByAutomatedEmailRecipientId) {
        if (openedAt) {
          revisionIds.add(automationActionRevisionId);
          recipientIds.push(id);
        }
      }

      await repository.withTransaction(async (trx) => {
        await repository.lockActionRevisions(trx, revisionIds);

        const notYetOpened = await repository.lockNotYetOpenedEmailRecipients(trx, recipientIds);
        const newOpensPerRevision = new AutoFillingMap<string, number>(() => 0);

        for (const [
          id,
          { deliveredAt, openedAt, automationActionRevisionId },
        ] of eventsByAutomatedEmailRecipientId) {
          await repository.setEmailRecipientDeliveredAndOpenedAt(trx, id, {
            deliveredAt,
            openedAt,
          });

          if (openedAt && notYetOpened.has(id)) {
            newOpensPerRevision.set(
              automationActionRevisionId,
              newOpensPerRevision.get(automationActionRevisionId) + 1,
            );
          }
        }

        for (const id of revisionIds) {
          const opens = newOpensPerRevision.get(id);
          if (!opens) {
            continue;
          }
          await repository.incrementEmailOpenedCount(trx, id, opens);
        }
      });
    },
  };
};

export type AutomationsApi2<RepositoryTransaction> = ReturnType<
  typeof createAutomationsApi2<RepositoryTransaction>
>;
