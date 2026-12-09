import type DomainEvents from '@tryghost/domain-events';
import errors from '@tryghost/errors';
import logging from '@tryghost/logging';
import ObjectId from 'bson-objectid';
import type { ReadonlyDeep } from 'type-fest';
import { AutoFillingMap } from '#support/collections';
import type { AutomationStepTerminalStatus } from './automation-step-status';
import type {
  AutomationsRepository2,
  AutomatedEmailRecipientTrackingData,
  EmailRecipientToInsert,
  LockedRunStep,
  RecordEmailSentOptions,
  RunStepToInsert,
  RunToInsert,
  TrackEmailClickedOptions,
} from './automations-repository-2';
import { AUTOMATION_RUN_STEP_PRIORITY_HIGH, AUTOMATION_RUN_STEP_PRIORITY_LOW } from './constants';
import { StartAutomationsPollEvent } from './events/start-automations-poll-event';
import { getReadyAtForAction } from './util/get-ready-at-for-action';

type Labs = {
  isSet(key: 'automations' | 'automationsLeadMagnets' | 'automationsSegments'): boolean;
};

type MemberStatus = 'free' | 'paid' | 'gift' | 'comped';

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
  labs,
  repository,
}: Readonly<{
  domainEvents: Pick<typeof DomainEvents, 'dispatch'>;
  fakeWaitHoursMultiplier: null | number;
  labs: Labs;
  repository: AutomationsRepository2<RepositoryTransaction>;
}>) => {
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
      const updated = await repository.updateLockedRunSteps(
        trx,
        [step],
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
      return active && updated > 0;
    });

  return {
    deferStep: async (
      step: LockedRunStep & { step_attempts: number },
      readyAt: Readonly<Date>,
    ): Promise<void> => {
      await rescheduleStep(step, readyAt, step.step_attempts - 1);
    },

    /** Finish the steps this runner still owns and enqueue their next steps; returns each one's next ready time. */
    finishStepsAndEnqueueNext: async (
      steps: ReadonlyArray<
        LockedRunStep & { action_id: string; automation_run_id: string; priority: number }
      >,
    ): Promise<Map<string, Date | null>> => {
      if (steps.length === 0) {
        return new Map();
      }

      return await repository.withTransaction(async (trx) => {
        const ownedIds = await repository.lockOwnedRunSteps(trx, steps);
        const owned = steps.filter((step) => ownedIds.has(step.id));
        const now = new Date();
        await repository.updateLockedRunSteps(trx, owned, {
          status: 'finished',
          finished_at: now,
          updated_at: now,
        });

        const nextActions = new Map<
          string,
          Awaited<ReturnType<typeof repository.findNextActionRevision>>
        >();
        for (const actionId of new Set(owned.map((step) => step.action_id))) {
          nextActions.set(actionId, await repository.findNextActionRevision(trx, actionId));
        }

        const result = new Map<string, Date | null>();
        const stepsToInsert: RunStepToInsert[] = [];
        for (const step of owned) {
          const next = nextActions.get(step.action_id);
          if (!next) {
            result.set(step.id, null);
            continue;
          }
          const readyAt = getReadyAtForAction(next, now, fakeWaitHoursMultiplier);
          stepsToInsert.push({
            id: ObjectId().toHexString(),
            created_at: now,
            updated_at: now,
            automation_run_id: step.automation_run_id,
            automation_action_revision_id: next.automation_action_revision_id,
            ready_at: readyAt,
            priority: step.priority,
          });
          result.set(step.id, readyAt);
        }
        await repository.insertRunSteps(trx, stepsToInsert);

        return result;
      });
    },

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
      const updated = await repository.withConnection((connection) =>
        repository.updateLockedRunSteps(connection, [step], {
          status,
          finished_at: now,
          updated_at: now,
        }),
      );
      return updated > 0;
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

    recordEmailsSent: async (sent: ReadonlyArray<RecordEmailSentOptions>): Promise<void> => {
      if (sent.length === 0) {
        return;
      }

      const now = new Date();
      const sentCountsByRevision = new AutoFillingMap<string, number>(() => 0);
      for (const { automationActionRevisionId } of sent) {
        sentCountsByRevision.set(
          automationActionRevisionId,
          sentCountsByRevision.get(automationActionRevisionId) + 1,
        );
      }
      const recipients = sent.map((options): EmailRecipientToInsert => {
        const { automationActionRevisionId, mailgunMessageId } = options;
        return {
          id: ObjectId().toHexString(),
          created_at: now,
          updated_at: now,
          member_id: options.memberId,
          member_uuid: options.memberUuid,
          member_email: options.memberEmail,
          member_name: options.memberName,
          automation_action_revision_id: automationActionRevisionId,
          automation_run_step_id: options.automationRunStepId,
          ...(mailgunMessageId ? { mailgun_message_id: mailgunMessageId } : {}),
          track_clicks: options.trackClicks,
          track_opens: options.trackOpens,
        };
      });

      await repository.withTransaction(async (trx) => {
        // Lock the revisions (via these updates) before the recipient insert,
        // whose foreign keys would otherwise take shared locks on them first.
        // Click and open tracking also lock revisions before recipients, in
        // ID order, so a consistent order avoids deadlocks between them.
        for (const revisionId of [...sentCountsByRevision.keys()].toSorted()) {
          await repository.incrementEmailSentCount(
            trx,
            revisionId,
            sentCountsByRevision.get(revisionId),
          );
        }
        await repository.insertEmailRecipients(trx, recipients);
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
