import type { AutomationsRepository } from '../../../../../core/server/services/automations/automations-repository';

export const fakeConnection = Symbol();
export type TestAutomationsRepositoryConnection = typeof fakeConnection;

const errorIfCalled = <T extends PropertyKey>(keys: ReadonlyArray<T>): Record<T, () => never> => {
  const result = {} as Record<T, () => never>;
  for (const key of keys) {
    result[key] = () => {
      throw new Error(`${String(key)} should not be called`);
    };
  }
  return result;
};

export const createTestAutomationsRepository = (
  overrides: Partial<AutomationsRepository<TestAutomationsRepositoryConnection>> = {},
) => {
  return {
    withConnection: (fn) => fn(fakeConnection),
    withTransaction: (fn) => fn(fakeConnection),
    ...errorIfCalled([
      'automationExists',
      'automationHasAction',
      'automationHasAnyActions',
      'automationHasUndeletedActions',
      'cancelPendingSteps',
      'clearLabelReferences',
      'deleteAutomationEdges',
      'deleteTriggerRules',
      'fetchAndLockMembers',
      'findAutomatedEmailRecipientsByMailgunIds',
      'findAutomationIdBySlug',
      'findAutomationMemberEnrollments',
      'findConvertibleActiveWelcomeAutomationIds',
      'findEmailDesignSettingIdBySlug',
      'findEmailRecipientForClick',
      'findFirstActionRevisions',
      'findFirstWelcomeEmail',
      'findNextActionRevision',
      'findNextPendingReadyAt',
      'findReadyStepIds',
      'findRunWithMember',
      'getActionLinks',
      'getMemberEnrollments',
      'getNumberOfAutomations',
      'getRunMembers',
      'getTriggerRulesForAutomations',
      'hasActiveLabelAddedTrigger',
      'hasActiveLabelAutomation',
      'incrementEmailClickedCount',
      'incrementEmailOpenedCount',
      'incrementEmailSentCount',
      'insertActionEdges',
      'insertActionRevisions',
      'insertActions',
      'insertAutomation',
      'insertAutomationIfSlugMissing',
      'insertEmailRecipient',
      'insertRunSteps',
      'insertRuns',
      'insertTriggerRules',
      'isAutomationActiveForRunStep',
      'loadActionEmailCounts',
      'loadAutomation',
      'loadAutomations',
      'loadCurrentActions',
      'loadEdgeRows',
      'loadExistingActionIds',
      'loadLatestActionRevisions',
      'loadLockedSteps',
      'loadRecordedRunSteps',
      'loadTriggerRuleDefinitions',
      'loadUndeletedActions',
      'lockActionRevisions',
      'lockAutomation',
      'lockAutomationChanges',
      'lockNotYetOpenedEmailRecipients',
      'lockPaidTiers',
      'lockReadySteps',
      'lockTriggerLabel',
      'probeMemberSearch',
      'setAutomationStatuses',
      'setEmailRecipientClickedAt',
      'setEmailRecipientDeliveredAndOpenedAt',
      'softDeleteActions',
      'updateAutomation',
      'updateLockedRunStep',
    ]),
    ...overrides,
  } satisfies AutomationsRepository<TestAutomationsRepositoryConnection>;
};
