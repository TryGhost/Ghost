import assert from 'node:assert/strict';
import type { AutomationTriggerRuleDefinition } from './trigger-rules';
import type { AutomationsApi2 } from './automations-api-2';
import type { RecordEmailSentOptions } from './automations-repository-2';
import type { AutomationStepToRun, AutomationsRepository } from './automations-repository';
import { getMailgunError } from '../../lib/mailgun/mailgun-error';
import logging from '@tryghost/logging';
import errors from '@tryghost/errors';
import { MAX_ATTEMPTS, MAX_STEPS_PER_POLL, RETRY_DELAY_MS } from './constants';
// @ts-expect-error Models currently lack type definitions.
import { Member } from '../../models';

const settingsCache = require('../../../shared/settings-cache');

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

type SendEmailStep = Extract<AutomationStepToRun, { type: 'send_email' }>;

type EmailSend = {
  step: SendEmailStep;
  memberId: string;
  member: { email: string; name: string | null; uuid: string };
};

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
  automationsApi: Pick<AutomationsRepository, 'fetchAndLockSteps' | 'finishStepAndEnqueueNext'> &
    Pick<AutomationsApi2<unknown>, 'markStepTerminal' | 'recordEmailSent' | 'retryStep'>;
  enqueueAnotherPollAt: (date: Readonly<Date>) => unknown;
  scheduleAutomationEmailAnalyticsJob: () => Promise<void>;
  memberWelcomeEmailService: MemberWelcomeEmailService;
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
 * Runs the checks every claimed step must pass. A step that fails one is marked terminal and this
 * returns `null`; otherwise it returns the member it loaded.
 */
const checkStep = async (
  automationsApi: PollOptions['automationsApi'],
  step: AutomationStepToRun,
): Promise<MemberModel | null> => {
  if (step.automation_status !== 'active') {
    await automationsApi.markStepTerminal(step, 'automation disabled');
    return null;
  }

  if (step.step_attempts > MAX_ATTEMPTS) {
    await markMaxAttemptsExceeded(automationsApi, step);
    return null;
  }

  if (!step.member_id) {
    await automationsApi.markStepTerminal(step, 'member unsubscribed');
    return null;
  }

  // For paid_subscription_changed triggers, only the destination rules determine whether the run continues.
  // Other trigger types have no 'from' rules, so this filter leaves them unchanged.
  const rulesToCheck = step.automation_trigger_rules.filter((rule) => rule.direction !== 'from');
  const labelRule = rulesToCheck.find((rule) => rule.trigger_type === 'label_added');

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
    return null;
  }

  // The member exists, but do they still match the trigger rules for this automation?
  if (
    labelRule &&
    !member.related('labels').models.some((label) => label.id === labelRule.label_id)
  ) {
    await automationsApi.markStepTerminal(step, 'member label removed');
    return null;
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
    return null;
  }

  return member;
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
 * Splits sends into batches that each go out in one Mailgun call. A batch holds at most
 * `batchSize` sends of one action revision, so all its recipients get the same email, and no
 * address twice, because Mailgun keys recipient variables by address. Each send joins the first
 * batch it fits, so claim order is kept within each batch.
 */
const batchEmailSends = (sends: readonly EmailSend[], batchSize: number): EmailSend[][] => {
  const batchesByRevision = new Map<string, { sends: EmailSend[]; addresses: Set<string> }[]>();
  for (const send of sends) {
    const revisionId = send.step.automation_action_revision_id;
    const address = send.member.email.toLowerCase();
    let batches = batchesByRevision.get(revisionId);
    if (!batches) {
      batches = [];
      batchesByRevision.set(revisionId, batches);
    }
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
 * Runs part of a step's processing. That part retries or fails the step itself when something goes
 * wrong, so an error that still reaches here, such as a failed retry, is only logged, and the step
 * stays locked until its lock goes stale.
 */
const runStep = async <T>(step: AutomationStepToRun, run: () => Promise<T>): Promise<T | null> => {
  try {
    return await run();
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

type WaitStep = Extract<AutomationStepToRun, { type: 'wait' }>;

/** An email step that passed `checkStep`, with the member it loaded. */
type EligibleEmailStep = { step: SendEmailStep; member: MemberModel };

/** Splits eligible steps by type, so each type is processed its own way. */
const groupByStepType = (
  eligibleSteps: readonly { step: AutomationStepToRun; member: MemberModel }[],
): { waits: WaitStep[]; emails: EligibleEmailStep[] } => {
  const waits: WaitStep[] = [];
  const emails: EligibleEmailStep[] = [];
  for (const { step, member } of eligibleSteps) {
    const { id, type } = step;
    switch (step.type) {
      case 'wait':
        waits.push(step);
        break;
      case 'send_email':
        emails.push({ step, member });
        break;
      default: {
        // Leave the step locked until its lock goes stale, as for any step that can't be processed.
        const _exhaustive: never = step;
        void _exhaustive;
        logging.error(
          { system: { event: 'automations.poll.step_failed', step_id: id } },
          `[AUTOMATIONS] Unexpected automation step type ${type}`,
        );
      }
    }
  }
  return { waits, emails };
};

/** Finishes each wait step. Resolves to the earliest time a step next needs a poll. */
const processWaitSteps = async (
  automationsApi: PollOptions['automationsApi'],
  steps: readonly WaitStep[],
): Promise<Date | null> => {
  const nextReadyAts = await Promise.all(
    steps.map((step) => runStep(step, () => finishStep(automationsApi, step))),
  );
  return dateMin(...nextReadyAts);
};

/**
 * Checks the member's email preferences. Resolves to what to send if they still get the email;
 * never finishes the step. `retryAt` is set when the step was retried instead.
 */
const prepareEmailSend = async (
  automationsApi: PollOptions['automationsApi'],
  { step, member }: EligibleEmailStep,
): Promise<{ emailSend: EmailSend | null; retryAt: Date | null }> => {
  assert(step.member_id, `Checked step ${step.id} has no member`);
  // Unlike `checkStep`, a failure here retries the step, as a failed send does.
  try {
    if (!hasUpdatesAndAnnouncementsEnabled(member)) {
      await automationsApi.markStepTerminal(step, 'member unsubscribed');
      return { emailSend: null, retryAt: null };
    }
    const emailSend: EmailSend = {
      step,
      memberId: step.member_id,
      // Note that we don't use `automation_run.member_email` here. That's only for the historical record, not for functionality.
      member: {
        email: member.get('email'),
        name: member.get('name'),
        uuid: member.get('uuid'),
      },
    };
    return { emailSend, retryAt: null };
  } catch (err) {
    return {
      emailSend: null,
      retryAt: await handleStepExecutionFailure({ automationsApi, err, step }),
    };
  }
};

/** What happened to one send: why it wasn't sent, or what to record about it. */
type Delivery = { emailSend: EmailSend } & (
  | { sent: false; err: unknown }
  | {
      sent: true;
      record: Pick<RecordEmailSentOptions, 'mailgunMessageId' | 'trackClicks' | 'trackOpens'>;
    }
);

/** Sends a batch in one call. Resolves to each of its sends' deliveries. */
const deliverBatch = async (
  memberWelcomeEmailService: MemberWelcomeEmailService,
  batch: readonly EmailSend[],
  { trackClicks, trackOpens }: Readonly<{ trackClicks: boolean; trackOpens: boolean }>,
): Promise<Delivery[]> => {
  let sendResults: Map<string, { mailgunMessageId?: string }>;
  try {
    const [firstSend] = batch;
    assert(firstSend, 'Empty email batch');
    const { step: firstStep } = firstSend;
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
    // One call sends the whole batch, so every send in it failed, and no send outside it did.
    return batch.map((emailSend) => ({ emailSend, sent: false, err }));
  }

  return batch.map((emailSend): Delivery => {
    const sendResult = sendResults.get(emailSend.step.id);
    if (!sendResult) {
      const err = new errors.InternalServerError({
        message: `Missing send result for step ${emailSend.step.id}`,
      });
      return { emailSend, sent: false, err };
    }
    const { mailgunMessageId } = sendResult;
    const record = {
      ...(mailgunMessageId ? { mailgunMessageId } : {}),
      trackClicks,
      // Only Mailgun sends can produce open events for automation emails
      trackOpens: trackOpens && Boolean(mailgunMessageId),
    };
    return { emailSend, sent: true, record };
  });
};

/**
 * Records and finishes a sent step, or retries a step that wasn't sent. Resolves to the earliest
 * time the step next needs a poll.
 */
const settleEmailStep = async (
  automationsApi: PollOptions['automationsApi'],
  delivery: Delivery,
): Promise<Date | null> => {
  const { step } = delivery.emailSend;
  if (!delivery.sent) {
    return await handleStepExecutionFailure({ automationsApi, err: delivery.err, step });
  }
  await recordEmailSent(automationsApi, delivery.emailSend, delivery.record);
  return await finishStep(automationsApi, step);
};

/** Sends the emails in batches, then records and finishes each sent step. */
const sendEmails = async ({
  automationsApi,
  memberWelcomeEmailService,
  emailSends,
}: Readonly<
  Pick<PollOptions, 'automationsApi' | 'memberWelcomeEmailService'> & {
    emailSends: readonly EmailSend[];
  }
>): Promise<{ nextReadyAts: (Date | null)[]; sentWithMailgun: boolean }> => {
  const settle = (deliveries: readonly Delivery[]) =>
    Promise.all(
      deliveries.map((delivery) =>
        runStep(delivery.emailSend.step, () => settleEmailStep(automationsApi, delivery)),
      ),
    );

  let settings: { batches: EmailSend[][]; trackClicks: boolean; trackOpens: boolean };
  try {
    const batchSize = memberWelcomeEmailService.getBatchSize();
    assert(Number.isInteger(batchSize) && batchSize > 0, `Invalid email batch size ${batchSize}`);
    settings = {
      batches: batchEmailSends(emailSends, batchSize),
      trackClicks: Boolean(settingsCache.get('email_track_clicks')),
      trackOpens: Boolean(settingsCache.get('email_track_opens')),
    };
  } catch (err) {
    // Nothing can be sent, so every step retries.
    const nextReadyAts = await settle(
      emailSends.map((emailSend) => ({ emailSend, sent: false, err })),
    );
    return { nextReadyAts, sentWithMailgun: false };
  }
  const { batches, ...tracking } = settings;

  // Each batch's steps are settled as soon as it's sent, not after every batch is, so a slow batch
  // doesn't hold up the others' steps, and a crash before a step finishes can only resend its batch.
  const batchResults = await Promise.all(
    batches.map(async (batch) => {
      const deliveries = await deliverBatch(memberWelcomeEmailService, batch, tracking);
      const nextReadyAts = await settle(deliveries);
      const sentWithMailgun = deliveries.some(
        (delivery) => delivery.sent && Boolean(delivery.record.mailgunMessageId),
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
 * Sends each email step's email in batches, unless its member opted out, and records and finishes
 * each sent step. Resolves to the earliest time a step next needs a poll.
 */
const processEmailSteps = async ({
  automationsApi,
  memberWelcomeEmailService,
  scheduleAutomationEmailAnalyticsJob,
  steps,
}: Readonly<
  Pick<
    PollOptions,
    'automationsApi' | 'memberWelcomeEmailService' | 'scheduleAutomationEmailAnalyticsJob'
  > & { steps: readonly EligibleEmailStep[] }
>): Promise<Date | null> => {
  const prepared = await Promise.all(
    steps.map((eligible) =>
      runStep(eligible.step, () => prepareEmailSend(automationsApi, eligible)),
    ),
  );
  const retryAts = prepared.map((result) => result?.retryAt ?? null);
  const emailSends = prepared.flatMap((result) => (result?.emailSend ? [result.emailSend] : []));
  if (emailSends.length === 0) {
    return dateMin(...retryAts);
  }

  const sent = await sendEmails({ automationsApi, memberWelcomeEmailService, emailSends });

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

/** The earliest of the given dates, or `null` if there are none. */
const dateMin = (...dates: readonly (Date | null)[]): Date | null =>
  dates.reduce<Date | null>((min, date) => (date && (!min || date < min) ? date : min), null);

export const poll = async ({
  automationsApi,
  enqueueAnotherPollAt,
  scheduleAutomationEmailAnalyticsJob,
  memberWelcomeEmailService,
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

  // A step that fails a check is ended here, whatever its type.
  const checked = await Promise.all(
    steps.map((step) =>
      runStep(step, async () => {
        const member = await checkStep(automationsApi, step);
        return member ? { step, member } : null;
      }),
    ),
  );
  const { waits, emails } = groupByStepType(checked.filter((result) => result !== null));

  // Each handles its own step and send failures, so one type's failure doesn't lose the other's next poll.
  const [waitReadyAt, emailReadyAt] = await Promise.all([
    processWaitSteps(automationsApi, waits),
    processEmailSteps({
      automationsApi,
      memberWelcomeEmailService,
      scheduleAutomationEmailAnalyticsJob,
      steps: emails,
    }),
  ]);

  const nextPollAt = dateMin(nextStepReadyAt, fullClaimPollAt, waitReadyAt, emailReadyAt);
  if (nextPollAt) {
    enqueueAnotherPollAt(nextPollAt);
  }
};
