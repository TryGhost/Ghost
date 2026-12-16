import type { AutomationRunMember, AutomationStepToRun } from './automations-repository';
import type { AutomationStepTerminalStatus } from './automation-step-status';
import type { AutomationTriggerRule, AutomationTriggerRuleDefinition } from './trigger-rules';
import type { DistributedOmit, Promisable, ReadonlyDeep } from 'type-fest';
import type { z } from 'zod';
import type {
  actionEmailCountsRowSchema,
  actionIdentityRowSchema,
  addAutomationDataSchema,
  automationRowSchema,
  currentActionRowSchema,
  latestActionRevisionRowSchema,
  recordedRunStepSchema,
  welcomeEmailRowSchema,
} from './automations-schemas';

export type AddAutomationData = z.infer<typeof addAutomationDataSchema>;

export type ActionLink = {
  url: string;
  clicked_count: number;
};

export type AutomationRow = z.input<typeof automationRowSchema>;

export type ActionEmailCounts = Omit<z.infer<typeof actionEmailCountsRowSchema>, 'action_id'>;

export type ActionRevisionToInsert = {
  id: string;
  action_id: string;
  created_at: string;
  wait_hours: number | null;
  email_subject: string | null;
  email_lexical: string | null;
  email_design_setting_id: string | null;
};

type WelcomeEmailRow = z.infer<typeof welcomeEmailRowSchema>;

export type CurrentActionRow = z.infer<typeof currentActionRowSchema>;

export type LatestActionRevisionRow = z.infer<typeof latestActionRevisionRowSchema>;

export type ActionToInsert = {
  id: string;
  created_at: Date;
  updated_at: Date;
  automation_id: string;
  type: 'wait' | 'send_email';
};

export type ClaimedStep = DistributedOmit<AutomationStepToRun, 'automation_trigger_rules'>;

export type EdgeRow = {
  source_action_id: string;
  target_action_id: string;
};

export type RunStepToInsert = {
  id: string;
  created_at: Date;
  updated_at: Date;
  automation_run_id: string;
  automation_action_revision_id: string;
  ready_at: Date;
  priority: number;
};

export type RunToInsert = {
  id: string;
  created_at: Date;
  updated_at: Date;
  automation_id: string;
  member_id: string;
  member_email: string;
};

export type AutomatedEmailRecipientTrackingData = {
  deliveredAt?: Date;
  openedAt?: Date;
  automationActionRevisionId: string;
};

export type AutomatedEmailRecipientWithMailgunId = {
  id: string;
  mailgun_message_id: string;
  automation_action_revision_id: string;
};

export type RecordEmailSentOptions = Readonly<{
  automationActionRevisionId: string;
  automationRunStepId: string;
  mailgunMessageId?: string | null;
  memberEmail: string;
  memberId: string;
  memberName: string | null;
  memberUuid: string;
  trackClicks: boolean;
  trackOpens: boolean;
}>;

export type EmailRecipientToInsert = {
  id: string;
  created_at: Date;
  updated_at: Date;
  member_id: string;
  member_uuid: string;
  member_email: string;
  member_name: string | null;
  automation_action_revision_id: string;
  automation_run_step_id: string;
  mailgun_message_id: string | null;
  track_clicks: boolean;
  track_opens: boolean;
};

export type RecordedRun = {
  id: string;
  automation_id: string;
  created_at: Date;
  member: AutomationRunMember | null;
};

export type RecordedRunStep = z.infer<typeof recordedRunStepSchema>;

export type LockedRunStep = Readonly<{
  id: string;
  locked_by: string;
}>;

type LockedRunStepUpdate = ReadonlyDeep<
  | {
      status: AutomationStepTerminalStatus;
      finished_at: Date;
      updated_at: Date;
    }
  | {
      status: 'pending';
      started_at: null;
      finished_at: null;
      ready_at: Date;
      step_attempts?: number;
      updated_at: Date;
    }
>;

export type TrackEmailClickedOptions = ReadonlyDeep<{
  automationActionRevisionId: string;
  automationRunStepId: string;
  memberId: string;
  clickedAt: Date;
}>;

type EmailRecipientClickRow = {
  id: string;
  clicked_at: Date | null;
};

type NextActionRevisionRow = {
  action_id: string;
  automation_action_revision_id: string;
} & ({ type: 'wait'; wait_hours: number } | { type: 'send_email' });

/**
 * Data storage abstraction for automations.
 *
 * Implementations of this interface should have limited logic. Each should
 * roughly correspond to one database query. Logic should live in callers.
 *
 * NOTE: `AutomationsRepository2` will soon subsume `AutomationsRepository`. See NY-1704.
 */
export type AutomationsRepository2<Connection> = {
  automationExists: (connection: Connection, automationId: string) => Promisable<boolean>;

  automationHasAction: (
    connection: Connection,
    automationId: string,
    actionId: string,
  ) => Promisable<boolean>;

  automationHasAnyActions: (connection: Connection, automationId: string) => Promisable<boolean>;

  automationHasUndeletedActions: (
    connection: Connection,
    automationId: string,
  ) => Promisable<boolean>;

  cancelPendingSteps: (
    connection: Connection,
    automationId: string,
    now: Readonly<Date>,
    staleLockCutoff: Readonly<Date>,
  ) => Promisable<void>;

  /** Clear deleted label references without losing the trigger type. */
  clearLabelReferences: (connection: Connection, labelId: string) => Promisable<void>;

  deleteAutomationEdges: (connection: Connection, automationId: string) => Promisable<void>;

  /** Delete all trigger rules for an automation. */
  deleteTriggerRules: (connection: Connection, automationId: string) => Promisable<void>;

  /** Fetch some member data and lock them for the rest of the connection. */
  fetchAndLockMembers: (
    connection: Connection,
    memberIds: Iterable<string>,
  ) => Promisable<Array<{ id: string; email: string }>>;

  /** Find sent automation email recipients by their Mailgun message IDs. */
  findAutomatedEmailRecipientsByMailgunIds: (
    connection: Connection,
    mailgunMessageIds: ReadonlyArray<string>,
  ) => Promisable<AutomatedEmailRecipientWithMailgunId[]>;

  /** Find enrollments for some members in some automations. */
  findAutomationMemberEnrollments: (
    connection: Connection,
    automationIds: ReadonlyArray<string>,
    memberIds: ReadonlyArray<string>,
  ) => Promisable<Array<{ automation_id: string; member_id: string }>>;

  findAutomationIdBySlug: (connection: Connection, slug: string) => Promisable<string | null>;

  findConvertibleActiveWelcomeAutomationIds: (
    connection: Connection,
    slugs: readonly string[],
  ) => Promisable<string[]>;

  findEmailDesignSettingIdBySlug: (
    connection: Connection,
    slug: string,
  ) => Promisable<string | null>;

  /** Find (and lock) a recipient with click tracking enabled. */
  findEmailRecipientForClick: (
    connection: Connection,
    options: Omit<TrackEmailClickedOptions, 'clickedAt'>,
  ) => Promisable<undefined | EmailRecipientClickRow>;

  /** Find the first action revision for all automations that match these trigger criteria. */
  findFirstActionRevisions: (
    connection: Connection,
    options: ReadonlyDeep<
      | {
          eventName: 'membership_started';
          memberStatus: 'free' | 'paid';
          memberTierIds: string[];
        }
      | {
          eventName: 'paid_subscription_changed';
          memberStatus: 'free' | 'paid';
          memberTierIds: string[];
          previousMemberTierIds: string[];
        }
      | {
          eventName: 'label_added';
          labelId: string;
        }
    >,
  ) => Promisable<Array<NextActionRevisionRow & { automation_id: string }>>;

  findFirstWelcomeEmail: (
    connection: Connection,
    automationId: string,
  ) => Promisable<WelcomeEmailRow | null>;

  /**
   * Find the next action's latest revision.
   *
   * Null if no such action exists, or if the automation is inactive.
   */
  findNextActionRevision: (
    connection: Connection,
    sourceActionId: string,
    automationRunId: string,
  ) => Promisable<NextActionRevisionRow | null>;

  /** Return the earliest ready time among ready steps, or null. */
  findNextPendingReadyAt: (
    connection: Connection,
    staleLockCutoff: Date,
  ) => Promisable<Date | null>;

  /** Return ready step IDs. */
  findReadyStepIds: (
    connection: Connection,
    options: {
      limit: number;
      now: Date;
      staleLockCutoff: Date;
    },
  ) => Promisable<string[]>;

  findRunWithMember: (
    connection: Connection,
    automationId: string,
    runId: string,
  ) => Promisable<RecordedRun | null>;

  getActionLinks: (connection: Connection, actionId: string) => Promisable<ActionLink[]>;

  /** Find every automation a member has entered, regardless of run progress. */
  getMemberEnrollments: (connection: Connection, memberId: string) => Promisable<string[]>;

  /** Get the count of all automations. */
  getNumberOfAutomations: (connection: Connection) => Promisable<number>;

  getRunMembers: (
    connection: Connection,
    automationId: string,
    runIds: readonly string[],
    search?: string,
  ) => Promisable<Map<string, AutomationRunMember | null>>;

  /** Is there an active automation that uses this label? */
  hasActiveLabelAddedTrigger: (connection: Connection, labelId: string) => Promisable<boolean>;

  /** Check for a current active automation referencing a label. */
  hasActiveLabelAutomation: (connection: Connection, labelId: string) => Promisable<boolean>;

  /** Increment the number of recipients that clicked this revision. */
  incrementEmailClickedCount: (connection: Connection, revisionId: string) => Promisable<void>;

  /** Increment the number of recipients that opened this revision. */
  incrementEmailOpenedCount: (
    connection: Connection,
    actionRevisionId: string,
    count: number,
  ) => Promisable<void>;

  /** Increment the number of emails sent for this revision. */
  incrementEmailSentCount: (connection: Connection, revisionId: string) => Promisable<void>;

  insertActionEdges: (connection: Connection, edges: readonly EdgeRow[]) => Promisable<void>;

  insertActionRevisions: (
    connection: Connection,
    toInsert: readonly ActionRevisionToInsert[],
  ) => Promisable<void>;

  /** Insert automation actions. */
  insertActions: (
    connection: Connection,
    toInsert: ReadonlyArray<ActionToInsert>,
  ) => Promisable<void>;

  insertAutomation: (connection: Connection, row: AutomationRow) => Promisable<void>;

  insertAutomationIfSlugMissing: (connection: Connection, row: AutomationRow) => Promisable<void>;

  /** Insert an automated email recipient. */
  insertEmailRecipient: (
    connection: Connection,
    toInsert: Readonly<EmailRecipientToInsert>,
  ) => Promisable<void>;

  /** Insert automation run steps. Typically coupled with the insertion of an equal number of runs. */
  insertRunSteps: (
    connection: Connection,
    toInsert: ReadonlyArray<RunStepToInsert>,
  ) => Promisable<void>;

  /** Insert automation runs. Typically coupled with the insertion of an equal number of steps. */
  insertRuns: (connection: Connection, toInsert: ReadonlyArray<RunToInsert>) => Promisable<void>;

  /** Insert automation trigger rules. */
  insertTriggerRules: (
    connection: Connection,
    toInsert: ReadonlyArray<AutomationTriggerRule>,
  ) => Promisable<void>;

  /** Is this step's automation active? */
  isAutomationActiveForRunStep: (connection: Connection, runStepId: string) => Promisable<boolean>;

  loadActionEmailCounts: (
    connection: Connection,
    actionIds: ReadonlyArray<string>,
  ) => Promisable<Map<string, ActionEmailCounts>>;

  loadAutomation: (
    connection: Connection,
    automationId: string,
  ) => Promisable<AutomationRow | null>;

  loadAutomations: (connection: Connection) => Promisable<AutomationRow[]>;

  loadCurrentActions: (
    connection: Connection,
    automationId: string,
  ) => Promisable<CurrentActionRow[]>;

  /** Load the edges connecting (non-deleted) actions. */
  loadEdgeRows: (connection: Connection, automationId: string) => Promisable<EdgeRow[]>;

  loadExistingActionIds: (
    connection: Connection,
    actionIds: readonly string[],
  ) => Promisable<string[]>;

  loadLatestActionRevisions: (
    connection: Connection,
    actionIds: readonly string[],
  ) => Promisable<LatestActionRevisionRow[]>;

  /** Load steps owned by this lock. */
  loadLockedSteps: (
    connection: Connection,
    candidateIds: string[],
    lockId: string,
  ) => Promisable<ClaimedStep[]>;

  loadRecordedRunSteps: (
    connection: Connection,
    automationId: string,
    runId: string,
  ) => Promisable<RecordedRunStep[]>;

  loadTriggerRuleDefinitions: (
    connection: Connection,
    automationId: string,
  ) => Promisable<AutomationTriggerRuleDefinition[]>;

  loadUndeletedActions: (
    connection: Connection,
    automationId: string,
  ) => Promisable<z.infer<typeof actionIdentityRowSchema>[]>;

  /** Load this automation's trigger rules. */
  getTriggerRulesForAutomations: (
    connection: Connection,
    automationIds: string[],
  ) => Promisable<AutomationTriggerRule[]>;

  /**
   * Lock revisions for the lifetime of this transaction. Useful to avoid
   * foreign-key lock deadlocks.
   */
  lockActionRevisions: (connection: Connection, revisionIds: Iterable<string>) => Promisable<void>;

  lockAutomation: (connection: Connection, automationId: string) => Promisable<void>;

  /** Prevent concurrent publication and deletion of an automation's trigger label. */
  lockAutomationChanges: (connection: Connection) => Promisable<void>;

  /** Lock recipients whose first open has not yet been recorded. */
  lockNotYetOpenedEmailRecipients: (
    connection: Connection,
    automatedEmailRecipientIds: readonly string[],
  ) => Promisable<Set<string>>;

  lockPaidTiers: (
    connection: Connection,
    tierIds: readonly string[],
    status: 'active' | 'any',
  ) => Promisable<string[]>;

  /** Lock any steps that are ready. */
  lockReadySteps: (
    connection: Connection,
    options: {
      candidateIds: string[];
      lockId: string;
      now: Date;
      staleLockCutoff: Date;
    },
  ) => Promisable<void>;

  lockTriggerLabel: (connection: Connection, labelId: string | null) => Promisable<string | null>;

  probeMemberSearch: (
    connection: Connection,
    automationId: string,
    query: string,
  ) => Promisable<string[] | null>;

  setAutomationStatuses: (
    connection: Connection,
    automationIds: readonly string[],
    status: AutomationRow['status'],
  ) => Promisable<void>;

  /**
   * Set the email's "clicked" timestamp. Returns whether a recipient was
   * updated.
   */
  setEmailRecipientClickedAt: (
    connection: Connection,
    recipientId: string,
    clickedAt: Readonly<Date>,
  ) => Promisable<boolean>;

  /** Preserve the earliest delivery and open timestamps for a recipient. */
  setEmailRecipientDeliveredAndOpenedAt: (
    connection: Connection,
    automatedEmailRecipientId: string,
    events: ReadonlyDeep<Pick<AutomatedEmailRecipientTrackingData, 'deliveredAt' | 'openedAt'>>,
  ) => Promisable<void>;

  softDeleteActions: (
    connection: Connection,
    actionIds: readonly string[],
    deletedAt: Readonly<Date>,
  ) => Promisable<void>;

  updateAutomation: (
    connection: Connection,
    automationId: string,
    changes: Pick<AutomationRow, 'name' | 'description' | 'status' | 'updated_at'>,
  ) => Promisable<void>;

  /**
   * Update a step and clear its lock, but only if it is still pending and
   * locked by this runner. Returns whether the step was updated.
   *
   * This stops a runner that lost its lock from changing the step. For
   * example: runner A locks a step, the lock goes stale, runner B reclaims it,
   * and then runner A finishes. Runner A must not update the step.
   */
  updateLockedRunStep: (
    connection: Connection,
    step: LockedRunStep,
    changes: LockedRunStepUpdate,
  ) => Promisable<boolean>;

  /** Run a function within a repository connection. */
  withConnection: <ReturnT>(fn: (connection: Connection) => ReturnT) => ReturnT;

  /** Run a function within a repository transaction. */
  withTransaction: <ReturnT>(fn: (transaction: Connection) => ReturnT) => Promisable<ReturnT>;
};
