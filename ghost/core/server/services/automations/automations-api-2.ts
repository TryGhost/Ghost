import type DomainEvents from '@tryghost/domain-events';
import errors from '@tryghost/errors';
import logging from '@tryghost/logging';
import ObjectId from 'bson-objectid';
import { randomUUID } from 'node:crypto';
import type { ReadonlyDeep } from 'type-fest';
import type UrlUtils from '@tryghost/url-utils';
import { AutoFillingMap } from '#support/collections';
import { entryDate, getEntryStatsWindow, parseEntryStatsOptions } from './automation-entry-stats';
import type { AutomationStepTerminalStatus } from './automation-step-status';
import type { AutomationStepToRun } from './automations-repository';
import type {
  AutomationsRepository2,
  AutomatedEmailRecipientTrackingData,
  ClaimedStep,
  EmailRecipientToInsert,
  LockedRunStep,
  RecordEmailSentOptions,
  RunStepToInsert,
  RunToInsert,
  TrackEmailClickedOptions,
} from './automations-repository-2';
import {
  AUTOMATION_RUN_STEP_PRIORITY_HIGH,
  AUTOMATION_RUN_STEP_PRIORITY_LOW,
  SEGMENT_ENTERED_BATCH_SIZE,
} from './constants';
import { StartAutomationsPollEvent } from './events/start-automations-poll-event';
import { getStaleLockCutoff } from './stale-lock-cutoff';
import { fetchAutomationPerformanceStats, type TinybirdClient } from './tinybird-automation-stats';
import type { AutomationTriggerRule } from './trigger-rules';
import { getReadyAtForAction } from './util/get-ready-at-for-action';

type Labs = {
  isSet(key: 'automations' | 'automationsLeadMagnets' | 'automationsSegments'): boolean;
};

type MemberStatus = 'free' | 'paid' | 'gift' | 'comped';

const messages = {
  automationActionNotFound: 'Automation action not found.',
  automationNotFound: 'Automation not found.',
  tinybirdEntriesOutsideRange: 'Tinybird returned entries outside the requested range.',
  tinybirdPerformanceStatsFailed: 'Could not load Tinybird automation performance stats.',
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
  fakeWaitHoursMultiplier,
  getTinybirdClient,
  labs,
  repository,
  urlUtils,
}: Readonly<{
  domainEvents: Pick<typeof DomainEvents, 'dispatch'>;
  fakeWaitHoursMultiplier: null | number;
  getTinybirdClient: () => TinybirdClient | null;
  labs: Labs;
  repository: AutomationsRepository2<RepositoryTransaction>;
  urlUtils: Pick<UrlUtils, 'transformReadyToAbsolute'>;
}>) => {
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

  const notify = async (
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
      | {
          eventName: 'segment_entered';
          segmentId: string;
          memberIds: string[];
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
      case 'segment_entered':
        if (!labs.isSet('automationsSegments')) {
          return;
        }
        priority = AUTOMATION_RUN_STEP_PRIORITY_LOW;
        ({ memberIds } = event);
        findFirstActionOptions = { eventName, segmentId: event.segmentId };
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
    assertAutomationExists,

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

    deferStep: async (
      step: LockedRunStep & { step_attempts: number },
      readyAt: Readonly<Date>,
    ): Promise<void> => {
      await rescheduleStep(step, readyAt, step.step_attempts - 1);
    },

    enterMembersIntoSegmentAutomations: async (
      getMemberIdsInSegment: (segmentId: string) => Promise<readonly string[]>,
    ): Promise<void> => {
      if (!labs.isSet('automations') || !labs.isSet('automationsSegments')) {
        return;
      }

      const segmentIds = await repository.withConnection((connection) =>
        repository.findActiveTriggerSegmentIds(connection),
      );

      for (const segmentId of segmentIds) {
        try {
          const memberIds = await getMemberIdsInSegment(segmentId);
          for (let offset = 0; offset < memberIds.length; offset += SEGMENT_ENTERED_BATCH_SIZE) {
            await notify({
              eventName: 'segment_entered',
              segmentId,
              memberIds: memberIds.slice(offset, offset + SEGMENT_ENTERED_BATCH_SIZE),
            });
          }
        } catch (err) {
          logging.error(
            {
              err,
              system: {
                event: 'automations.segment_entered.segment_failed',
                segment_id: segmentId,
              },
            },
            `[AUTOMATIONS] Failed to enter members of segment ${segmentId} into automations`,
          );
        }
      }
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

    notify,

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
