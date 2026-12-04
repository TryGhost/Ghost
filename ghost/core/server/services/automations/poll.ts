import assert from 'node:assert/strict';
import type { AutomationTriggerRuleDefinition } from './trigger-rules';
import type { AutomationsApi2 } from './automations-api-2';
import type { AutomationStepToRun, AutomationsRepository } from './automations-repository';
import { getMailgunError } from '../../lib/mailgun/mailgun-error';
import logging from '@tryghost/logging';
import errors from '@tryghost/errors';
import { MAX_ATTEMPTS, MAX_STEPS_PER_BATCH, RETRY_DELAY_MS } from './constants';
// @ts-expect-error Models currently lack type definitions.
import { Member } from '../../models';

const settingsCache = require('../../../shared/settings-cache');

type MemberWelcomeEmailService = {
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
  isMemberInSegment: (memberId: string, segmentId: string) => Promise<boolean>;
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

const processStep = async ({
  automationsApi,
  isMemberInSegment,
  memberWelcomeEmailService,
  scheduleAutomationEmailAnalyticsJob,
  step,
}: Readonly<
  Pick<
    PollOptions,
    | 'automationsApi'
    | 'isMemberInSegment'
    | 'memberWelcomeEmailService'
    | 'scheduleAutomationEmailAnalyticsJob'
  > & {
    step: AutomationStepToRun;
  }
>): Promise<Date | null> => {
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

  if (segmentRule) {
    const { segment_id: segmentId } = segmentRule;
    let isInSegment = false;
    if (segmentId) {
      try {
        isInSegment = await isMemberInSegment(step.member_id, segmentId);
      } catch (err) {
        return await handleStepExecutionFailure({ automationsApi, err, step });
      }
    }
    if (!isInSegment) {
      await automationsApi.markStepTerminal(step, 'member left segment');
      return null;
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
    return null;
  }

  let nextReadyAt: Date | null = null;

  try {
    switch (step.type) {
      case 'wait':
        break;
      case 'send_email': {
        if (!hasUpdatesAndAnnouncementsEnabled(member)) {
          await automationsApi.markStepTerminal(step, 'member unsubscribed');
          return null;
        }
        const trackClicks = Boolean(settingsCache.get('email_track_clicks'));
        const trackOpens = Boolean(settingsCache.get('email_track_opens'));
        const sendResults = await memberWelcomeEmailService.sendAutomationEmailBatch({
          email: {
            designSettingId: step.email_design_setting_id,
            lexical: step.email_lexical,
            subject: step.email_subject,
          },
          automationActionRevisionId: step.automation_action_revision_id,
          trackOpens,
          trackClicks,
          recipients: [
            {
              stepId: step.id,
              member: {
                // Note that we don't use `automation_run.member_email` here. That's only for the historical record, not for functionality.
                email: member.get('email'),
                name: member.get('name'),
                uuid: member.get('uuid'),
              },
            },
          ],
        });
        const stepResult = sendResults.get(step.id);
        assert(stepResult, `Missing send result for step ${step.id}`);
        const { mailgunMessageId } = stepResult;
        // Only Mailgun sends can produce open events for automation emails
        const trackOpensForRecipient = trackOpens && Boolean(mailgunMessageId);
        try {
          await automationsApi.recordEmailSent({
            automationActionRevisionId: step.automation_action_revision_id,
            automationRunStepId: step.id,
            ...(mailgunMessageId ? { mailgunMessageId } : {}),
            memberEmail: member.get('email'),
            memberId: step.member_id,
            memberName: member.get('name'),
            memberUuid: member.get('uuid'),
            trackClicks,
            trackOpens: trackOpensForRecipient,
          });
        } catch (err) {
          logging.error(
            {
              err,
              system: {
                event: 'automations.poll.recipient_persistence_failed',
                member_id: step.member_id,
                step_id: step.id,
              },
            },
            `[AUTOMATIONS] Failed to record automated email recipient for step ${step.id}`,
          );
        }
        if (mailgunMessageId) {
          try {
            await scheduleAutomationEmailAnalyticsJob();
          } catch (err) {
            logging.error(
              {
                err,
                system: {
                  event: 'automations.poll.analytics_scheduling_failed',
                  member_id: step.member_id,
                  step_id: step.id,
                },
              },
              `[AUTOMATIONS] Failed to schedule email analytics job for step ${step.id}`,
            );
          }
        }
        break;
      }
      default: {
        const _exhaustive: never = step;
        throw new errors.InternalServerError({
          message: `Unexpected automation step type ${_exhaustive}`,
        });
      }
    }

    nextReadyAt = await automationsApi.finishStepAndEnqueueNext(step);
  } catch (err) {
    return await handleStepExecutionFailure({
      automationsApi,
      err,
      step,
    });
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

const dateMin = (a: Date | null, b: Date | null): Date | null => {
  if (!a) {
    return b;
  }
  if (!b) {
    return a;
  }
  return a < b ? a : b;
};

export const poll = async ({
  automationsApi,
  enqueueAnotherPollAt,
  isMemberInSegment,
  scheduleAutomationEmailAnalyticsJob,
  memberWelcomeEmailService,
}: Readonly<PollOptions>): Promise<void> => {
  const { steps, nextStepReadyAt } = await automationsApi.fetchAndLockSteps(MAX_STEPS_PER_BATCH);

  let nextPollAt = nextStepReadyAt;

  // tl;dr: this may enqueue 1 unnecessary poll. That's worth it.
  //
  // If the batch is full, that means one of two things:
  //
  // 1. The number of remaining steps after this batch is positive. In other
  //    words, this batch doesn't cover everything.
  // 2. The number of remaining steps after this batch is 0. In other words,
  //    this is the last batch (for now).
  //
  // With the current design, we can't tell the difference! That is suboptimal.
  //
  // We *could* fix this by doing another query. But we don't because:
  //
  // - for most batches, we'd be doing an unnecessary query
  // - unnecessary polls do not impact correctness. At worst, they are a waste
  // - it would add complexity
  if (steps.length >= MAX_STEPS_PER_BATCH) {
    nextPollAt = dateMin(nextPollAt, new Date());
  }

  await Promise.all(
    steps.map(async (step) => {
      try {
        const stepNextPollAt = await processStep({
          automationsApi,
          isMemberInSegment,
          memberWelcomeEmailService,
          scheduleAutomationEmailAnalyticsJob,
          step,
        });
        nextPollAt = dateMin(nextPollAt, stepNextPollAt);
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
        return;
      }
    }),
  );

  if (nextPollAt) {
    enqueueAnotherPollAt(nextPollAt);
  }
};
