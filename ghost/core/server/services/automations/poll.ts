import assert from 'node:assert/strict';
import type { Promisable } from 'type-fest';
import type { AutomationTriggerRuleDefinition } from './trigger-rules';
import type { AutomationsApi2 } from './automations-api-2';
import type { RecordEmailSentOptions } from './automations-repository-2';
import type { AutomationStepToRun, AutomationsRepository } from './automations-repository';
import { getMailgunError } from '../../lib/mailgun/mailgun-error';
import logging from '@tryghost/logging';
import errors from '@tryghost/errors';
import { AutoFillingMap } from '#support/collections';
import { fireAndForget } from '#support/async';
import {
  DRAIN_WAKE_UP_DELAY_MS,
  MAX_ATTEMPTS,
  MAX_STEPS_PER_POLL,
  RETRY_DELAY_MS,
} from './constants';
import { dateMin } from './util/date-min';
import { getEmailHoldRecheckAt } from './util/email-hold';
// @ts-expect-error Models currently lack type definitions.
import { Member } from '../../models';
import settingsCache from '../../../shared/settings-cache';

type MemberWelcomeEmailService = {
  getBatchSize: () => number;
  sendAutomationEmailBatch: (options: {
    email: {
      designSettingId: string | null;
      lexical: string;
      subject: string;
    };
    automationActionRevisionId: string;
    trackOpens: boolean;
    trackClicks: boolean;
    recipients: {
      stepId: string;
      member: {
        email: string;
        name: string | null;
        uuid: string;
      };
    }[];
  }) => Promise<Map<string, { mailgunMessageId?: string }>>;
};

type WaitStep = Extract<AutomationStepToRun, { type: 'wait' }>;
type SendEmailStep = Extract<AutomationStepToRun, { type: 'send_email' }>;

type EmailSend = {
  step: SendEmailStep;
  memberId: string;
  member: { email: string; name: string | null; uuid: string };
};

/** What happened to one send: why it wasn't sent, or what to record about it. */
type EmailSendResult = { emailSend: EmailSend } & (
  | {
      sent: false;
      err: unknown;
    }
  | {
      sent: true;
      toRecord: Pick<RecordEmailSentOptions, 'mailgunMessageId' | 'trackClicks' | 'trackOpens'>;
    }
);

type MemberModel = {
  get(key: 'name'): string | null;
  get(key: 'email' | 'status' | 'uuid'): string;
  get(key: 'enable_updates_and_announcements'): boolean | null;
  related(key: 'newsletters'): {
    models: unknown[];
  };
  related(key: 'products' | 'labels'): {
    models: { id: string }[];
  };
};

type PollOptions = {
  automationsApi: Pick<AutomationsRepository, 'fetchAndLockSteps'> &
    Pick<
      AutomationsApi2<unknown>,
      | 'deferStep'
      | 'finishStepAndEnqueueNext'
      | 'markStepTerminal'
      | 'recordEmailSent'
      | 'retryStep'
    >;
  enqueueAnotherPollAt: (date: Readonly<Date>) => unknown;
  isMemberInSegment: (memberId: string, segmentId: string) => Promise<boolean>;
  scheduleAutomationEmailAnalyticsJob: () => Promise<void>;
  memberWelcomeEmailService: MemberWelcomeEmailService;
  isEmailVerificationRequired: () => Promise<boolean>;
};

type CheckStepResult =
  | { member: MemberModel; retryAt: null }
  | { member: null; retryAt: Date | null };

const groupByStepType = (
  steps: readonly AutomationStepToRun[],
): { emails: SendEmailStep[]; waits: WaitStep[] } => {
  const emails: SendEmailStep[] = [];
  const waits: WaitStep[] = [];
  for (const step of steps) {
    switch (step.type) {
      case 'send_email':
        emails.push(step);
        break;
      case 'wait':
        waits.push(step);
        break;
      default: {
        const _exhaustive: never = step;
        throw new errors.InternalServerError({
          message: `Unexpected automation step ${_exhaustive}`,
        });
      }
    }
  }
  return { emails, waits };
};

const getExpectedMemberStatus = (
  rule: Readonly<AutomationTriggerRuleDefinition>,
): 'free' | 'paid' | 'any' => {
  const triggerType = rule.trigger_type;
  switch (triggerType) {
    case 'free_signup':
      return 'free';
    case 'paid_subscription_started':
      return 'paid';
    case 'paid_subscription_changed':
      return rule.scope === 'free' ? 'free' : 'paid';
    case 'label_added':
    case 'segment_entered':
      return 'any';
    default: {
      const _exhaustive: never = triggerType;
      throw new errors.InternalServerError({
        message: `Unexpected automation trigger type: ${_exhaustive}`,
      });
    }
  }
};

const doesMemberMatchTriggerRuleStatus = (
  member: MemberModel,
  rule: Readonly<AutomationTriggerRuleDefinition>,
): boolean => {
  const expectedMemberStatus = getExpectedMemberStatus(rule);
  const actualMemberStatus = member.get('status');
  switch (expectedMemberStatus) {
    case 'free':
      if (actualMemberStatus !== 'free') {
        return false;
      }
      break;
    case 'paid':
      if (actualMemberStatus !== 'paid' && actualMemberStatus !== 'gift') {
        return false;
      }
      break;
    case 'any':
      return true;
    default: {
      const _exhaustive: never = expectedMemberStatus;
      throw new errors.InternalServerError({
        message: `Unexpected expected member status: ${_exhaustive}`,
      });
    }
  }

  return true;
};

const doesMemberMatchTriggerRuleScope = (
  member: MemberModel,
  rule: Readonly<AutomationTriggerRuleDefinition>,
): boolean => {
  switch (rule.scope) {
    case null:
    case 'any_paid_tier':
    case 'free':
      return true;
    case 'specific_paid_tier':
      return member.related('products').models.some((tier) => tier.id === rule.product_id);
    default: {
      const _exhaustive: never = rule;
      throw new errors.InternalServerError({ message: `Unexpected rule: ${_exhaustive}` });
    }
  }
};

/**
 * Run a function for a step. If that function fails, log an error and return null.
 */
const runStepFn = async <T>(
  step: Pick<AutomationStepToRun, 'id'>,
  fn: () => Promisable<T>,
): Promise<T | null> => {
  try {
    return await fn();
  } catch (err) {
    logging.error(
      {
        err,
        system: {
          event: 'automations.poll.step_failed',
          step_id: step.id,
        },
      },
      `[AUTOMATIONS] Failed to process automation step ${step.id}`,
    );
    return null;
  }
};

const markMaxAttemptsExceeded = async (
  automationsApi: PollOptions['automationsApi'],
  step: AutomationStepToRun,
): Promise<void> => {
  await automationsApi.markStepTerminal(step, 'failed');
  logging.warn(
    {
      system: {
        event: 'automations.poll.max_attempts',
        step_id: step.id,
      },
    },
    `[AUTOMATIONS] Step ${step.id} exceeded max attempts`,
  );
};

const handleStepExecutionFailure = async ({
  automationsApi,
  err,
  step,
}: Readonly<{
  automationsApi: PollOptions['automationsApi'];
  err: unknown;
  step: AutomationStepToRun;
}>): Promise<Date | null> => {
  logging.error(
    {
      err: getMailgunError(err),
      system: {
        event: 'automations.poll.step_execution_failed',
        step_id: step.id,
      },
    },
    `[AUTOMATIONS] Failed to execute automation step ${step.id}`,
  );

  if (step.step_attempts < MAX_ATTEMPTS) {
    const retryAt = new Date(Date.now() + RETRY_DELAY_MS);
    const didRetry = await automationsApi.retryStep(step, retryAt);
    if (didRetry) {
      return retryAt;
    }
  } else {
    await markMaxAttemptsExceeded(automationsApi, step);
  }

  return null;
};

/**
 * Runs the checks every step must pass, such as "is this automation still active?".
 *
 * If checks fail, updates the step and resolves with a null member. If the
 * step will be retried, also resolves with the time to retry it.
 *
 * If checks succeed, resolves with the associated member model.
 */
const checkStep = async (
  {
    automationsApi,
    isMemberInSegment,
  }: Readonly<Pick<PollOptions, 'automationsApi' | 'isMemberInSegment'>>,
  step: AutomationStepToRun,
): Promise<CheckStepResult> => {
  if (step.automation_status !== 'active') {
    await automationsApi.markStepTerminal(step, 'automation disabled');
    return { member: null, retryAt: null };
  }

  if (step.step_attempts > MAX_ATTEMPTS) {
    await markMaxAttemptsExceeded(automationsApi, step);
    return { member: null, retryAt: null };
  }

  if (!step.member_id) {
    await automationsApi.markStepTerminal(step, 'member unsubscribed');
    return { member: null, retryAt: null };
  }

  // For paid_subscription_changed triggers, only the destination rules determine whether the run continues.
  // Other trigger types have no 'from' rules, so this filter leaves them unchanged.
  const rulesToCheck = step.automation_trigger_rules.filter((rule) => rule.direction !== 'from');
  const labelRule = rulesToCheck.find((rule) => rule.trigger_type === 'label_added');
  const segmentRule = rulesToCheck.find((rule) => rule.trigger_type === 'segment_entered');

  const memberRelationsToLoad: string[] = [];
  if (step.type === 'send_email') {
    memberRelationsToLoad.push('newsletters');
  }
  if (rulesToCheck.some((rule) => rule.scope === 'specific_paid_tier')) {
    memberRelationsToLoad.push('products');
  }
  if (labelRule) {
    memberRelationsToLoad.push('labels');
  }
  const member = (await Member.findOne(
    { id: step.member_id },
    { withRelated: memberRelationsToLoad },
  )) as MemberModel | null;

  if (!member) {
    // It's possible that the member was deleted between the time the step was fetched and now, though it's
    // unlikely. That's why we log a warning, not an error.
    logging.warn(
      {
        system: {
          event: 'automations.poll.member_missing',
          member_id: step.member_id,
          step_id: step.id,
        },
      },
      `[AUTOMATIONS] Member ${step.member_id} for step ${step.id} doesn't exist`,
    );
    await automationsApi.markStepTerminal(step, 'member unsubscribed');
    return { member: null, retryAt: null };
  }

  // The member exists, but do they still match the trigger rules for this automation?
  if (
    labelRule &&
    !member.related('labels').models.some((label) => label.id === labelRule.label_id)
  ) {
    await automationsApi.markStepTerminal(step, 'member label removed');
    return { member: null, retryAt: null };
  }

  if (segmentRule) {
    const { segment_id: segmentId } = segmentRule;
    let isInSegment = false;
    if (segmentId) {
      try {
        isInSegment = await isMemberInSegment(step.member_id, segmentId);
      } catch (err) {
        return {
          member: null,
          retryAt: await handleStepExecutionFailure({ automationsApi, err, step }),
        };
      }
    }
    if (!isInSegment) {
      await automationsApi.markStepTerminal(step, 'member left segment');
      return { member: null, retryAt: null };
    }
  }

  let matchingRule: (typeof rulesToCheck)[number] | undefined;
  let stillMatchesStatus = false;
  for (const rule of rulesToCheck) {
    if (!doesMemberMatchTriggerRuleStatus(member, rule)) {
      continue;
    }
    stillMatchesStatus = true;
    if (doesMemberMatchTriggerRuleScope(member, rule)) {
      matchingRule = rule;
      break;
    }
  }
  if (!matchingRule) {
    await automationsApi.markStepTerminal(
      step,
      stillMatchesStatus ? 'member changed tier' : 'member changed status',
    );
    return { member: null, retryAt: null };
  }

  return { member, retryAt: null };
};

const finishStep = async (
  automationsApi: PollOptions['automationsApi'],
  step: AutomationStepToRun,
): Promise<Date | null> => {
  let nextReadyAt: Date | null;
  try {
    nextReadyAt = await automationsApi.finishStepAndEnqueueNext(step);
  } catch (err) {
    return await handleStepExecutionFailure({ automationsApi, err, step });
  }

  logging.info(
    {
      system: {
        event: 'automations.poll.step_completed',
        step_id: step.id,
      },
    },
    `[AUTOMATIONS] Completed automation step ${step.id}`,
  );

  return nextReadyAt;
};

/**
 * Runs wait steps.
 *
 * Resolves with the earliest time we should poll.
 */
const processWaitSteps = async (
  options: Readonly<Pick<PollOptions, 'automationsApi' | 'isMemberInSegment'>>,
  steps: readonly WaitStep[],
): Promise<Date | null> => {
  const nextReadyAts = await Promise.all(
    steps.map((step) =>
      runStepFn(step, async () => {
        const { member, retryAt } = await checkStep(options, step);
        if (!member) {
          return retryAt;
        }
        return await finishStep(options.automationsApi, step);
      }),
    ),
  );
  return dateMin(...nextReadyAts);
};

/**
 * Does this user have automation emails enabled?
 *
 * Should only be called if the `newsletters` relation is loaded.
 */
const hasUpdatesAndAnnouncementsEnabled = (member: MemberModel): boolean => {
  const preference = member.get('enable_updates_and_announcements');

  if (preference !== null) {
    return preference;
  }

  const isSubscribedToAnyNewsletters = member.related('newsletters').models.length > 0;
  return isSubscribedToAnyNewsletters;
};

/**
 * Resolves to an email that should be sent, or a time to retry if something
 * failed, or an all-null result if the member has unsubscribed.
 */
const prepareEmailSend = async (
  options: Readonly<Pick<PollOptions, 'automationsApi' | 'isMemberInSegment'>>,
  step: SendEmailStep,
): Promise<{ emailSend: null; retryAt: Date | null } | { emailSend: EmailSend; retryAt: null }> => {
  const { automationsApi } = options;
  const { member, retryAt } = await checkStep(options, step);
  if (!member) {
    return { emailSend: null, retryAt };
  }

  assert(step.member_id, `Checked step ${step.id} has no member`);

  try {
    if (!hasUpdatesAndAnnouncementsEnabled(member)) {
      await automationsApi.markStepTerminal(step, 'member unsubscribed');
      return { emailSend: null, retryAt: null };
    }

    return {
      emailSend: {
        step,
        memberId: step.member_id,
        // Note that we don't use `automation_run.member_email` here. That's only for the historical record, not for functionality.
        member: {
          email: member.get('email'),
          name: member.get('name'),
          uuid: member.get('uuid'),
        },
      },
      retryAt: null,
    };
  } catch (err) {
    return {
      emailSend: null,
      retryAt: await handleStepExecutionFailure({ automationsApi, err, step }),
    };
  }
};

const prepareEmailSends = async (
  options: Readonly<Pick<PollOptions, 'automationsApi' | 'isMemberInSegment'>>,
  steps: readonly SendEmailStep[],
): Promise<{ emailSends: EmailSend[]; retryAts: Date[] }> => {
  const emailSends: EmailSend[] = [];
  const retryAts: Date[] = [];

  await Promise.all(
    steps.map((step) =>
      runStepFn(step, async () => {
        const { retryAt, emailSend } = await prepareEmailSend(options, step);
        if (retryAt) {
          retryAts.push(retryAt);
        }
        if (emailSend) {
          emailSends.push(emailSend);
        }
      }),
    ),
  );

  return { emailSends, retryAts };
};

const recordEmailSent = async (
  automationsApi: PollOptions['automationsApi'],
  { step, memberId, member }: EmailSend,
  options: Pick<RecordEmailSentOptions, 'mailgunMessageId' | 'trackClicks' | 'trackOpens'>,
): Promise<void> => {
  try {
    await automationsApi.recordEmailSent({
      automationActionRevisionId: step.automation_action_revision_id,
      automationRunStepId: step.id,
      memberEmail: member.email,
      memberId,
      memberName: member.name,
      memberUuid: member.uuid,
      ...options,
    });
  } catch (err) {
    logging.error(
      {
        err,
        system: {
          event: 'automations.poll.recipient_persistence_failed',
          member_id: memberId,
          step_id: step.id,
        },
      },
      `[AUTOMATIONS] Failed to record automated email recipient for step ${step.id}`,
    );
  }
};

/**
 * If an email sent successfully, record that. If the email didn't succeed, mark the step failed.
 *
 * Returns the next time we should poll for this step.
 */
const settleEmailStep = async (
  automationsApi: PollOptions['automationsApi'],
  emailSendResult: EmailSendResult,
): Promise<Date | null> => {
  const { step } = emailSendResult.emailSend;
  if (emailSendResult.sent) {
    await recordEmailSent(automationsApi, emailSendResult.emailSend, emailSendResult.toRecord);
    return await finishStep(automationsApi, step);
  } else {
    return await handleStepExecutionFailure({
      automationsApi,
      err: emailSendResult.err,
      step,
    });
  }
};
/**
 * Chunk email sends into batches. Each batch corresponds to one Mailgun call.
 */
const batchEmailSends = (sends: readonly EmailSend[], batchSize: number): EmailSend[][] => {
  const batchesByRevision = new AutoFillingMap<
    string,
    { sends: EmailSend[]; addresses: Set<string> }[]
  >(() => []);

  for (const send of sends) {
    const address = send.member.email.toLowerCase();

    const revisionId = send.step.automation_action_revision_id;
    const batches = batchesByRevision.get(revisionId);

    let batch = batches.find((b) => b.sends.length < batchSize && !b.addresses.has(address));
    if (!batch) {
      batch = { sends: [], addresses: new Set() };
      batches.push(batch);
    }

    batch.sends.push(send);
    batch.addresses.add(address);
  }

  return [...batchesByRevision.values()].flat().map((batch) => batch.sends);
};

const sendEmailBatch = async ({
  batch,
  memberWelcomeEmailService,
  trackClicks,
  trackOpens,
}: Readonly<{
  batch: readonly EmailSend[];
  memberWelcomeEmailService: MemberWelcomeEmailService;
  trackClicks: boolean;
  trackOpens: boolean;
}>): Promise<EmailSendResult[]> => {
  const [firstSend] = batch;
  assert(firstSend, 'Email batch should not be empty');
  const { step: firstStep } = firstSend;

  let sendResults: Map<string, { mailgunMessageId?: string }>;
  try {
    sendResults = await memberWelcomeEmailService.sendAutomationEmailBatch({
      email: {
        designSettingId: firstStep.email_design_setting_id,
        lexical: firstStep.email_lexical,
        subject: firstStep.email_subject,
      },
      automationActionRevisionId: firstStep.automation_action_revision_id,
      trackOpens,
      trackClicks,
      recipients: batch.map(({ step, member }) => ({ stepId: step.id, member })),
    });
  } catch (err) {
    return batch.map((emailSend) => ({ emailSend, sent: false, err }));
  }

  return batch.map((emailSend): EmailSendResult => {
    const sendResult = sendResults.get(emailSend.step.id);
    if (!sendResult) {
      const err = new errors.InternalServerError({
        message: `Missing send result for step ${emailSend.step.id}`,
      });
      return { emailSend, sent: false, err };
    }

    const { mailgunMessageId } = sendResult;
    return {
      emailSend,
      sent: true,
      toRecord: {
        ...(mailgunMessageId ? { mailgunMessageId } : {}),
        trackClicks,
        // Only Mailgun sends can produce open events for automation emails.
        trackOpens: trackOpens && Boolean(mailgunMessageId),
      },
    };
  });
};

/** Send emails and record that their steps are finished. */
const sendEmails = async ({
  automationsApi,
  memberWelcomeEmailService,
  emailSends,
  isEmailVerificationRequired,
}: Readonly<
  Pick<
    PollOptions,
    'automationsApi' | 'memberWelcomeEmailService' | 'isEmailVerificationRequired'
  > & {
    emailSends: readonly EmailSend[];
  }
>): Promise<{ nextReadyAts: (Date | null)[]; sentWithMailgun: boolean }> => {
  if (emailSends.length === 0) {
    return { nextReadyAts: [], sentWithMailgun: false };
  }

  const settle = (sendResults: readonly EmailSendResult[]) =>
    Promise.all(
      sendResults.map((sendResult) =>
        runStepFn(sendResult.emailSend.step, () => settleEmailStep(automationsApi, sendResult)),
      ),
    );

  const markAllFailed = async (err: unknown) => ({
    nextReadyAts: await settle(emailSends.map((emailSend) => ({ emailSend, sent: false, err }))),
    sentWithMailgun: false,
  });

  let recheckAt: Date | null;
  try {
    recheckAt = await getEmailHoldRecheckAt(isEmailVerificationRequired);
  } catch (err) {
    return await markAllFailed(err);
  }
  if (recheckAt) {
    await Promise.all(
      emailSends.map(({ step }) =>
        runStepFn(step, () => automationsApi.deferStep(step, recheckAt)),
      ),
    );
    return { nextReadyAts: [recheckAt], sentWithMailgun: false };
  }

  let batches: EmailSend[][];
  let trackClicks: boolean;
  let trackOpens: boolean;
  try {
    batches = batchEmailSends(emailSends, memberWelcomeEmailService.getBatchSize());
    trackClicks = Boolean(settingsCache.get('email_track_clicks'));
    trackOpens = Boolean(settingsCache.get('email_track_opens'));
  } catch (err) {
    return await markAllFailed(err);
  }

  const batchResults = await Promise.all(
    batches.map(async (batch) => {
      const sendResults = await sendEmailBatch({
        batch,
        memberWelcomeEmailService,
        trackClicks,
        trackOpens,
      });
      const nextReadyAts = await settle(sendResults);
      const sentWithMailgun = sendResults.some(
        (sendResult) => sendResult.sent && Boolean(sendResult.toRecord.mailgunMessageId),
      );
      return { nextReadyAts, sentWithMailgun };
    }),
  );

  return {
    nextReadyAts: batchResults.flatMap(({ nextReadyAts }) => nextReadyAts),
    sentWithMailgun: batchResults.some(({ sentWithMailgun }) => sentWithMailgun),
  };
};

/**
 * Runs email steps.
 *
 * Resolves with the earliest time we should poll.
 */
const processEmailSteps = async ({
  automationsApi,
  isMemberInSegment,
  memberWelcomeEmailService,
  scheduleAutomationEmailAnalyticsJob,
  steps,
  isEmailVerificationRequired,
}: Readonly<
  Pick<
    PollOptions,
    | 'automationsApi'
    | 'isMemberInSegment'
    | 'memberWelcomeEmailService'
    | 'scheduleAutomationEmailAnalyticsJob'
    | 'isEmailVerificationRequired'
  > & { steps: readonly SendEmailStep[] }
>): Promise<Date | null> => {
  const { emailSends, retryAts } = await prepareEmailSends(
    { automationsApi, isMemberInSegment },
    steps,
  );

  const sent = await sendEmails({
    automationsApi,
    memberWelcomeEmailService,
    emailSends,
    isEmailVerificationRequired,
  });

  if (sent.sentWithMailgun) {
    try {
      await scheduleAutomationEmailAnalyticsJob();
    } catch (err) {
      logging.error(
        {
          err,
          system: {
            event: 'automations.poll.analytics_scheduling_failed',
          },
        },
        '[AUTOMATIONS] Failed to schedule email analytics job',
      );
    }
  }

  return dateMin(...retryAts, ...sent.nextReadyAts);
};

const enqueuePollToKeepServerAliveDuringDrain = async (
  enqueueAnotherPollAt: PollOptions['enqueueAnotherPollAt'],
): Promise<void> => {
  await enqueueAnotherPollAt(new Date(Date.now() + DRAIN_WAKE_UP_DELAY_MS));
};

export const poll = async ({
  automationsApi,
  enqueueAnotherPollAt,
  isMemberInSegment,
  scheduleAutomationEmailAnalyticsJob,
  memberWelcomeEmailService,
  isEmailVerificationRequired,
}: Readonly<PollOptions>): Promise<void> => {
  const { steps, nextStepReadyAt } = await automationsApi.fetchAndLockSteps(MAX_STEPS_PER_POLL);

  // tl;dr: this may enqueue 1 unnecessary poll. That's worth it.
  //
  // If the poll claimed the most steps it can, that means one of two things:
  //
  // 1. The number of remaining steps after this poll is positive. In other
  //    words, this poll doesn't cover everything.
  // 2. The number of remaining steps after this poll is 0. In other words,
  //    this is the last poll (for now).
  //
  // With the current design, we can't tell the difference! That is suboptimal.
  //
  // We *could* fix this by doing another query. But we don't because:
  //
  // - for most polls, we'd be doing an unnecessary query
  // - unnecessary polls do not impact correctness. At worst, they are a waste
  // - it would add complexity
  const fullClaimPollAt = steps.length >= MAX_STEPS_PER_POLL ? new Date() : null;
  if (fullClaimPollAt) {
    fireAndForget(() => enqueuePollToKeepServerAliveDuringDrain(enqueueAnotherPollAt));
  }

  const { emails, waits } = groupByStepType(steps);

  const [emailReadyAt, waitReadyAt] = await Promise.all([
    processEmailSteps({
      automationsApi,
      isMemberInSegment,
      memberWelcomeEmailService,
      scheduleAutomationEmailAnalyticsJob,
      steps: emails,
      isEmailVerificationRequired,
    }),
    processWaitSteps({ automationsApi, isMemberInSegment }, waits),
  ]);

  const nextPollAt = dateMin(nextStepReadyAt, fullClaimPollAt, waitReadyAt, emailReadyAt);
  if (nextPollAt) {
    enqueueAnotherPollAt(nextPollAt);
  }
};
