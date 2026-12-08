import assert from 'node:assert/strict';
import sinon from 'sinon';
import logging from '@tryghost/logging';

import { poll } from '../../../../../core/server/services/automations/poll';
import type { AutomationStepToRun } from '../../../../../core/server/services/automations/automations-repository';
// @ts-expect-error Models currently lack type definitions.
import { Member } from '../../../../../core/server/models';
import settingsCache from '../../../../../core/shared/settings-cache';

const MAX_STEPS_PER_POLL = 100;
const RETRY_DELAY_MS = 10 * 60 * 1000;

type WaitStep = Extract<AutomationStepToRun, { type: 'wait' }>;
type SendEmailStep = Extract<AutomationStepToRun, { type: 'send_email' }>;
type StepSpecificField =
  | 'type'
  | 'wait_hours'
  | 'email_subject'
  | 'email_lexical'
  | 'email_design_setting_id';
type StepBase = Omit<AutomationStepToRun, StepSpecificField>;
type PollOptions = Parameters<typeof poll>[0];
type AutomationsApi = PollOptions['automationsApi'];

type StubbedFunction<TFunction extends (..._args: never[]) => unknown> = sinon.SinonStub<
  Parameters<TFunction>,
  ReturnType<TFunction>
>;

type AutomationsApiStubs = {
  [Method in keyof PollOptions['automationsApi']]: StubbedFunction<
    PollOptions['automationsApi'][Method]
  >;
};

type MemberWelcomeEmailServiceStubs = {
  [Method in keyof PollOptions['memberWelcomeEmailService']]: StubbedFunction<
    PollOptions['memberWelcomeEmailService'][Method]
  >;
};

type SendAutomationEmailBatch =
  PollOptions['memberWelcomeEmailService']['sendAutomationEmailBatch'];

// A Mailgun send: every recipient gets a Message-Id built from its step.
const sendWithMessageIds: SendAutomationEmailBatch = async ({ recipients }) =>
  new Map(
    recipients.map(({ stepId }) => [stepId, { mailgunMessageId: `${stepId}.hash@mg.example.com` }]),
  );

type PollOptionsStubs = PollOptions & {
  automationsApi: AutomationsApiStubs;
  enqueueAnotherPollAt: StubbedFunction<PollOptions['enqueueAnotherPollAt']>;
  memberWelcomeEmailService: MemberWelcomeEmailServiceStubs;
  isEmailVerificationRequired: sinon.SinonStub<[], Promise<boolean>>;
};

type MemberFixture = {
  id: string;
  email: string;
  name: string;
  status: string;
  uuid: string;
  enable_updates_and_announcements: boolean | null;
  newsletters: unknown[];
  products: { id: string }[];
  labels: { id: string }[];
};

// The event and step of a `logging` call.
const loggedEvent = (log: unknown) => {
  const { system } = log as { system: { event: string; step_id?: string } };
  return [system.event, system.step_id];
};

const fake = <TFunction extends (..._args: never[]) => unknown>(): StubbedFunction<TFunction> =>
  sinon.stub<Parameters<TFunction>, ReturnType<TFunction>>();

function buildMember(attrs: Partial<MemberFixture> = {}) {
  const values: MemberFixture = {
    id: 'member-id',
    email: 'member@example.com',
    name: 'Test Member',
    status: 'free',
    uuid: '00000000-0000-4000-8000-000000000001',
    enable_updates_and_announcements: true,
    newsletters: [{}],
    products: [],
    labels: [],
    ...attrs,
  };

  return {
    id: values.id,
    get(key: keyof MemberFixture): string | boolean | null | unknown[] {
      return values[key];
    },
    related(key: 'newsletters' | 'products' | 'labels') {
      return {
        models: values[key],
      };
    },
  };
}

function buildStep(attrs: Partial<StepBase> = {}): StepBase {
  return {
    id: `step-${Math.random()}`,
    locked_by: 'lock-id',
    automation_run_id: 'run-id',
    automation_id: 'automation-id',
    automation_trigger_rules: [
      {
        id: 'trigger-rule-1',
        automation_id: 'automation-id',
        created_at: new Date('2026-01-01T00:00:00Z'),
        trigger_type: 'free_signup',
        scope: null,
        product_id: null,
        direction: null,
      },
    ],
    automation_status: 'active',
    member_id: 'member-id',
    member_email: 'member@example.com',
    action_id: 'action-id',
    automation_action_revision_id: 'revision-id',
    ready_at: new Date(),
    priority: 10,
    step_attempts: 1,
    ...attrs,
  } satisfies StepBase;
}

function buildWaitStep(attrs: Partial<WaitStep> = {}): WaitStep {
  return {
    ...buildStep(attrs),
    type: 'wait',
    wait_hours: 24,
    ...attrs,
  } satisfies WaitStep;
}

function buildEmailStep(attrs: Partial<SendEmailStep> = {}): SendEmailStep {
  return {
    ...buildStep(attrs),
    type: 'send_email',
    email_subject: 'Welcome!',
    email_lexical: JSON.stringify({
      root: { children: [], direction: null, format: '', indent: 0, type: 'root', version: 1 },
    }),
    email_design_setting_id: null,
    ...attrs,
  } satisfies SendEmailStep;
}

describe('automations poll', function () {
  let automationsApi: AutomationsApiStubs;
  let memberWelcomeEmailService: MemberWelcomeEmailServiceStubs;
  let scheduleAutomationEmailAnalyticsJob: sinon.SinonStub;
  let options: PollOptionsStubs;
  let settingsCacheGet: sinon.SinonStub;
  // Each claimed member, as the poller's one member query would load it.
  let loadMember: sinon.SinonStub<[{ id: string }], Promise<ReturnType<typeof buildMember> | null>>;
  let memberQueries: { ids: string[]; withRelated: string[] }[];
  // Steps whose finish succeeded, in order, whether finished together or alone.
  let finishedSteps: Parameters<AutomationsApi['finishStepsAndEnqueueNext']>[0][number][];
  // Finishing any batch that contains one of these steps fails.
  let finishFailures: Set<string>;
  let nextReadyAts: Map<string, Date | null>;
  const recordedEmails = () =>
    automationsApi.recordEmailsSent.getCalls().flatMap((call) => call.args[0]);
  let clock: sinon.SinonFakeTimers;

  beforeEach(function () {
    clock = sinon.useFakeTimers({
      now: new Date('2026-01-01T12:00:00.000Z'),
      toFake: ['Date'],
    });

    automationsApi = {
      deferStep: fake<AutomationsApi['deferStep']>().resolves(),
      fetchAndLockSteps: fake<AutomationsApi['fetchAndLockSteps']>().resolves({
        steps: [],
        nextStepReadyAt: null,
      }),
      finishStepsAndEnqueueNext: fake<AutomationsApi['finishStepsAndEnqueueNext']>().callsFake(
        async (steps) => {
          if (steps.some((step) => finishFailures.has(step.id))) {
            throw new Error('finish failed');
          }
          finishedSteps.push(...steps);
          return new Map(steps.map((step) => [step.id, nextReadyAts.get(step.id) ?? null]));
        },
      ),
      markStepTerminal: fake<AutomationsApi['markStepTerminal']>().resolves(true),
      recordEmailsSent: fake<AutomationsApi['recordEmailsSent']>().resolves(),
      retryStep: fake<AutomationsApi['retryStep']>().resolves(true),
    };

    memberWelcomeEmailService = {
      getBatchSize: fake<PollOptions['memberWelcomeEmailService']['getBatchSize']>().returns(1000),
      sendAutomationEmailBatch: fake<
        PollOptions['memberWelcomeEmailService']['sendAutomationEmailBatch']
      >().callsFake(
        async ({ recipients }) => new Map(recipients.map(({ stepId }) => [stepId, {}])),
      ),
    };

    scheduleAutomationEmailAnalyticsJob = sinon.stub().resolves();

    options = {
      automationsApi,
      enqueueAnotherPollAt: fake<PollOptions['enqueueAnotherPollAt']>(),
      scheduleAutomationEmailAnalyticsJob,
      memberWelcomeEmailService,
      isEmailVerificationRequired: sinon.stub<[], Promise<boolean>>().resolves(false),
    };

    settingsCacheGet = sinon.stub(settingsCache, 'get');
    settingsCacheGet.withArgs('email_track_clicks').returns(false);
    settingsCacheGet.withArgs('email_track_opens').returns(false);
    finishedSteps = [];
    finishFailures = new Set();
    nextReadyAts = new Map();
    memberQueries = [];
    loadMember = sinon.stub<[{ id: string }], Promise<ReturnType<typeof buildMember> | null>>();
    loadMember.resolves(buildMember());
    sinon.stub(Member, 'where').callsFake((column: string, operator: string, ids: string[]) => {
      assert.equal(column, 'id');
      assert.equal(operator, 'in');
      return {
        fetchAll: async ({ withRelated }: { withRelated: string[] }) => {
          memberQueries.push({ ids, withRelated });
          const members = await Promise.all(
            ids.map(async (id) => {
              const member = await loadMember({ id });
              return member && { ...member, id };
            }),
          );
          return { models: members.filter((member) => member !== null) };
        },
      };
    });
  });

  afterEach(function () {
    clock.restore();
    sinon.restore();
  });

  it('does nothing when no steps are ready', async function () {
    await poll(options);

    sinon.assert.calledOnceWithExactly(automationsApi.fetchAndLockSteps, MAX_STEPS_PER_POLL);
    sinon.assert.notCalled(options.enqueueAnotherPollAt);
  });

  it('does not run when no steps are ready, but does enqueue a future poll if one will be ready in the future', async function () {
    const nextStepReadyAt = new Date(Date.now() + 60 * 1000);
    automationsApi.fetchAndLockSteps.resolves({ steps: [], nextStepReadyAt });

    await poll(options);

    sinon.assert.calledOnceWithExactly(options.enqueueAnotherPollAt, nextStepReadyAt);
  });

  it('finishes steps one at a time and retries only the failing one when finishing them together fails', async function () {
    const step1 = buildWaitStep({ id: 'step-1' });
    const step2 = buildWaitStep({ id: 'step-2' });
    const pollStart = Date.now();
    automationsApi.fetchAndLockSteps.resolves({ steps: [step1, step2], nextStepReadyAt: null });
    finishFailures.add(step1.id);

    await poll(options);

    const retryAt = automationsApi.retryStep.firstCall.args[1];
    assert.ok(Math.abs(retryAt.getTime() - (pollStart + RETRY_DELAY_MS)) < 2000);
    assert.deepEqual(automationsApi.finishStepsAndEnqueueNext.firstCall.args[0], [step1, step2]);
    assert.deepEqual(finishedSteps, [step2]);
    sinon.assert.calledOnceWithExactly(automationsApi.retryStep, step1, retryAt);
    sinon.assert.calledOnceWithExactly(options.enqueueAnotherPollAt, retryAt);
  });

  it('enqueues another immediate poll when the poll claims the most steps it can', async function () {
    const beforePoll = new Date();
    automationsApi.fetchAndLockSteps.resolves({
      steps: Array.from({ length: MAX_STEPS_PER_POLL }, () => buildWaitStep()),
      nextStepReadyAt: null,
    });

    await poll(options);

    const afterPoll = new Date();

    sinon.assert.calledWith(
      options.enqueueAnotherPollAt,
      sinon.match((date) => date instanceof Date && date >= beforePoll && date <= afterPoll),
    );
  });

  it('finishes wait steps together and polls when the earliest next step is ready', async function () {
    const later = new Date(Date.now() + 2 * 60 * 1000);
    const sooner = new Date(Date.now() + 60 * 1000);
    const steps = [
      buildWaitStep({ id: 'later' }),
      buildWaitStep({ id: 'sooner' }),
      buildWaitStep({ id: 'last' }),
    ];
    automationsApi.fetchAndLockSteps.resolves({ steps, nextStepReadyAt: null });
    nextReadyAts.set('later', later);
    nextReadyAts.set('sooner', sooner);

    await poll(options);

    sinon.assert.calledOnceWithExactly(automationsApi.finishStepsAndEnqueueNext, steps);
    sinon.assert.calledOnceWithExactly(options.enqueueAnotherPollAt, sooner);
  });

  it('requests a wake-up when the poll claims the most steps it can', async function () {
    automationsApi.fetchAndLockSteps.resolves({
      steps: Array.from({ length: MAX_STEPS_PER_POLL }, () => buildWaitStep()),
      nextStepReadyAt: null,
    });
    const { promise, resolve: registered } = Promise.withResolvers<void>();
    options.enqueueAnotherPollAt.onFirstCall().returns(promise);

    await poll(options);

    sinon.assert.calledWith(
      options.enqueueAnotherPollAt,
      sinon.match((date) => Math.abs(date.getTime() - Date.now() - 15 * 60 * 1000) < 2000),
    );
    registered();
  });

  it('marks the step failed without sending when max attempts are exceeded', async function () {
    const nextStepReadyAt = new Date(Date.now() + 60 * 1000);
    const step = buildEmailStep({ step_attempts: 11 });
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt });

    await poll(options);

    sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
    sinon.assert.calledOnceWithExactly(automationsApi.markStepTerminal, step, 'failed');
    sinon.assert.calledOnceWithExactly(options.enqueueAnotherPollAt, nextStepReadyAt);
  });

  it('bails if the automation is inactive', async function () {
    const step = buildEmailStep({ automation_status: 'inactive' });
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });

    await poll(options);

    sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
    sinon.assert.calledOnceWithExactly(
      automationsApi.markStepTerminal,
      step,
      'automation disabled',
    );
  });

  it('bails if the member no longer exists', async function () {
    const step = buildEmailStep();
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    loadMember.resolves(null);

    await poll(options);

    sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
    sinon.assert.calledOnceWithExactly(
      automationsApi.markStepTerminal,
      step,
      'member unsubscribed',
    );
  });

  describe('free signup trigger', function () {
    let step: SendEmailStep;

    beforeEach(function () {
      step = buildEmailStep({
        automation_trigger_rules: [
          {
            id: 'free-signup-rule',
            automation_id: 'automation-id',
            created_at: new Date('2026-01-01T00:00:00Z'),
            trigger_type: 'free_signup',
            scope: null,
            product_id: null,
            direction: null,
          },
        ],
      });
      automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    });

    it('bails out if the member becomes paid', async function () {
      loadMember.resolves(buildMember({ status: 'paid' }));

      await poll(options);

      sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
      sinon.assert.calledOnceWithExactly(
        automationsApi.markStepTerminal,
        step,
        'member changed status',
      );
    });

    it('continues when the member remains free', async function () {
      await poll(options);

      sinon.assert.notCalled(automationsApi.markStepTerminal);
      assert.deepEqual(finishedSteps, [step]);
      sinon.assert.calledOnce(memberWelcomeEmailService.sendAutomationEmailBatch);
    });
  });

  describe('paid subscription started', function () {
    it('bails out if the member becomes free', async function () {
      const step = buildEmailStep({
        automation_trigger_rules: [
          {
            id: 'trigger-rule-2',
            automation_id: 'automation-id',
            created_at: new Date('2026-01-01T00:00:00Z'),
            trigger_type: 'paid_subscription_started',
            scope: 'any_paid_tier',
            product_id: null,
            direction: null,
          },
        ],
      });
      automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
      loadMember.resolves(buildMember({ status: 'free' }));

      await poll(options);

      sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
      sinon.assert.calledOnceWithExactly(
        automationsApi.markStepTerminal,
        step,
        'member changed status',
      );
    });

    it('continues when the member still matches at least one trigger rule', async function () {
      const step = buildWaitStep({
        automation_trigger_rules: [
          {
            id: 'trigger-rule-3',
            automation_id: 'automation-id',
            created_at: new Date('2026-01-01T00:00:00Z'),
            trigger_type: 'paid_subscription_started',
            scope: 'specific_paid_tier',
            product_id: 'bronze',
            direction: null,
          },
          {
            id: 'trigger-rule-4',
            automation_id: 'automation-id',
            created_at: new Date('2026-01-01T00:00:00Z'),
            trigger_type: 'paid_subscription_started',
            scope: 'specific_paid_tier',
            product_id: 'silver',
            direction: null,
          },
        ],
      });
      automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
      loadMember.resolves(buildMember({ status: 'paid', products: [{ id: 'bronze' }] }));

      await poll(options);

      assert.deepEqual(finishedSteps, [step]);
      sinon.assert.notCalled(automationsApi.markStepTerminal);
    });

    it('continues when the member moves between matching tiers', async function () {
      const attrs: Partial<StepBase> = {
        automation_trigger_rules: [
          {
            id: 'trigger-rule-5',
            automation_id: 'automation-id',
            created_at: new Date('2026-01-01T00:00:00Z'),
            trigger_type: 'paid_subscription_started',
            scope: 'specific_paid_tier',
            product_id: 'silver',
            direction: null,
          },
          {
            id: 'trigger-rule-6',
            automation_id: 'automation-id',
            created_at: new Date('2026-01-01T00:00:00Z'),
            trigger_type: 'paid_subscription_started',
            scope: 'specific_paid_tier',
            product_id: 'gold',
            direction: null,
          },
        ],
      };
      const waitStep = buildWaitStep({ ...attrs, id: 'wait-step' });
      const emailStep = buildEmailStep({ ...attrs, id: 'email-step' });
      const products = [{ id: 'silver' }];
      loadMember.resolves(buildMember({ status: 'paid', products }));
      automationsApi.fetchAndLockSteps
        .onFirstCall()
        .resolves({ steps: [waitStep], nextStepReadyAt: null });
      automationsApi.fetchAndLockSteps
        .onSecondCall()
        .resolves({ steps: [emailStep], nextStepReadyAt: null });

      await poll(options);
      assert.deepEqual(finishedSteps, [waitStep]);
      sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);

      products[0].id = 'gold';
      await poll(options);

      assert.deepEqual(finishedSteps, [waitStep, emailStep]);
      sinon.assert.notCalled(automationsApi.markStepTerminal);
      sinon.assert.calledOnce(memberWelcomeEmailService.sendAutomationEmailBatch);
    });

    it.each([
      {
        specName: 'tier does not match',
        products: [{ id: 'gold' }],
        automationTiers: ['bronze', 'silver'],
      },
      {
        specName: 'member has no tiers',
        products: [],
        automationTiers: ['bronze', 'silver'],
      },
    ])('bails out when $specName', async ({ products, automationTiers }) => {
      const step = buildEmailStep({
        automation_trigger_rules: automationTiers.map((productId) => ({
          id: `trigger-rule-${productId}`,
          automation_id: 'automation-id',
          created_at: new Date('2026-01-01T00:00:00Z'),
          trigger_type: 'paid_subscription_started',
          scope: 'specific_paid_tier',
          product_id: productId,
          direction: null,
        })),
      });
      automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
      loadMember.resolves(buildMember({ status: 'paid', products }));

      await poll(options);

      sinon.assert.calledOnceWithExactly(
        automationsApi.markStepTerminal,
        step,
        'member changed tier',
      );
      sinon.assert.notCalled(automationsApi.finishStepsAndEnqueueNext);
      sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
    });

    it('continues when the member has a gift subscription', async function () {
      const step = buildEmailStep({
        automation_trigger_rules: [
          {
            id: 'trigger-rule-8',
            automation_id: 'automation-id',
            created_at: new Date('2026-01-01T00:00:00Z'),
            trigger_type: 'paid_subscription_started',
            scope: 'any_paid_tier',
            product_id: null,
            direction: null,
          },
        ],
      });
      automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
      loadMember.resolves(buildMember({ status: 'gift' }));

      await poll(options);

      sinon.assert.calledOnce(memberWelcomeEmailService.sendAutomationEmailBatch);
      assert.deepEqual(finishedSteps, [step]);
    });
  });

  describe('paid subscription changed', function () {
    describe('paid tier destination', function () {
      let step: SendEmailStep;

      beforeEach(function () {
        step = buildEmailStep({
          automation_trigger_rules: [
            {
              id: 'from-bronze',
              automation_id: 'automation-id',
              created_at: new Date('2026-01-01T00:00:00Z'),
              trigger_type: 'paid_subscription_changed',
              scope: 'specific_paid_tier',
              product_id: 'bronze',
              direction: 'from',
            },
            {
              id: 'to-silver',
              automation_id: 'automation-id',
              created_at: new Date('2026-01-01T00:00:00Z'),
              trigger_type: 'paid_subscription_changed',
              scope: 'specific_paid_tier',
              product_id: 'silver',
              direction: 'to',
            },
          ],
        });
        automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
      });

      it('bails out for a tier change when the member only matches the From tier', async function () {
        loadMember.resolves(buildMember({ status: 'paid', products: [{ id: 'bronze' }] }));

        await poll(options);

        sinon.assert.calledOnceWithExactly(
          automationsApi.markStepTerminal,
          step,
          'member changed tier',
        );
        sinon.assert.notCalled(automationsApi.finishStepsAndEnqueueNext);
        sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
      });

      it('bails out for a status change even when the member still has the To tier', async function () {
        loadMember.resolves(buildMember({ status: 'free', products: [{ id: 'silver' }] }));

        await poll(options);

        sinon.assert.calledOnceWithExactly(
          automationsApi.markStepTerminal,
          step,
          'member changed status',
        );
        sinon.assert.notCalled(automationsApi.finishStepsAndEnqueueNext);
        sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
      });

      it('continues when the member still matches the To tier', async function () {
        loadMember.resolves(buildMember({ status: 'paid', products: [{ id: 'silver' }] }));

        await poll(options);

        assert.deepEqual(finishedSteps, [step]);
        sinon.assert.notCalled(automationsApi.markStepTerminal);
        sinon.assert.calledOnce(memberWelcomeEmailService.sendAutomationEmailBatch);
      });

      it('continues when a gift member still matches the To tier', async function () {
        loadMember.resolves(buildMember({ status: 'gift', products: [{ id: 'silver' }] }));

        await poll(options);

        assert.deepEqual(finishedSteps, [step]);
        sinon.assert.notCalled(automationsApi.markStepTerminal);
        sinon.assert.calledOnce(memberWelcomeEmailService.sendAutomationEmailBatch);
      });
    });

    describe('free destination', function () {
      let step: SendEmailStep;

      beforeEach(function () {
        step = buildEmailStep({
          automation_trigger_rules: [
            {
              id: 'from-paid',
              automation_id: 'automation-id',
              created_at: new Date('2026-01-01T00:00:00Z'),
              trigger_type: 'paid_subscription_changed',
              scope: 'any_paid_tier',
              product_id: null,
              direction: 'from',
            },
            {
              id: 'to-free',
              automation_id: 'automation-id',
              created_at: new Date('2026-01-01T00:00:00Z'),
              trigger_type: 'paid_subscription_changed',
              scope: 'free',
              product_id: null,
              direction: 'to',
            },
          ],
        });
        automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
      });

      it('continues when the member remains free', async function () {
        await poll(options);

        assert.deepEqual(finishedSteps, [step]);
        sinon.assert.notCalled(automationsApi.markStepTerminal);
        sinon.assert.calledOnce(memberWelcomeEmailService.sendAutomationEmailBatch);
      });

      it.each(['paid', 'gift'])(
        'bails out for a status change when the member becomes %s',
        async function (status) {
          loadMember.resolves(buildMember({ status }));

          await poll(options);

          sinon.assert.calledOnceWithExactly(
            automationsApi.markStepTerminal,
            step,
            'member changed status',
          );
          sinon.assert.notCalled(automationsApi.finishStepsAndEnqueueNext);
          sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
        },
      );
    });
  });

  describe('label added trigger', function () {
    const labelId = '64b6f7b7c8f1a2b3c4d5e6f8';
    const labelTrigger: Pick<StepBase, 'automation_trigger_rules'> = {
      automation_trigger_rules: [
        {
          id: 'label-rule',
          automation_id: 'automation-id',
          created_at: new Date(),
          trigger_type: 'label_added',
          label_id: labelId,
          scope: null,
          product_id: null,
          direction: null,
        },
      ],
    };

    it('executes for a member with a label', async function () {
      const step = buildEmailStep(labelTrigger);
      loadMember.resolves(
        buildMember({
          status: 'free',
          products: [],
          labels: [{ id: labelId }],
        }),
      );
      automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });

      await poll(options);

      sinon.assert.notCalled(automationsApi.markStepTerminal);
      assert.deepEqual(finishedSteps, [step]);
      sinon.assert.calledOnce(memberWelcomeEmailService.sendAutomationEmailBatch);
    });

    it.each([
      { step: buildWaitStep(labelTrigger), labels: [] },
      { step: buildEmailStep(labelTrigger), labels: [{ id: 'unrelated-label' }] },
    ])('stops a $step.type step when the trigger label is missing', async ({ step, labels }) => {
      loadMember.resolves(buildMember({ labels }));
      automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });

      await poll(options);

      sinon.assert.calledOnceWithExactly(
        automationsApi.markStepTerminal,
        step,
        'member label removed',
      );
      sinon.assert.notCalled(automationsApi.finishStepsAndEnqueueNext);
      sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
    });
  });

  it('ends the automation run if the member unsubscribed from updates & announcements', async function () {
    const step = buildEmailStep();
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    loadMember.resolves(buildMember({ enable_updates_and_announcements: false }));

    await poll(options);

    sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
    sinon.assert.notCalled(automationsApi.recordEmailsSent);
    sinon.assert.calledOnceWithExactly(
      automationsApi.markStepTerminal,
      step,
      'member unsubscribed',
    );
    sinon.assert.notCalled(automationsApi.finishStepsAndEnqueueNext);
    sinon.assert.notCalled(options.enqueueAnotherPollAt);
  });

  it('retries the step if we fail to end the run for an unsubscribed member', async function () {
    const step = buildEmailStep();
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    automationsApi.markStepTerminal.rejects(new Error('db down'));
    loadMember.resolves(buildMember({ enable_updates_and_announcements: false }));
    const pollStart = Date.now();

    await poll(options);

    sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
    sinon.assert.calledOnce(automationsApi.retryStep);
    const [retriedStep, retryAt] = automationsApi.retryStep.firstCall.args;
    assert.equal(retriedStep, step);
    assert.ok(Math.abs(retryAt.getTime() - (pollStart + RETRY_DELAY_MS)) < 2000);
    sinon.assert.calledOnceWithExactly(options.enqueueAnotherPollAt, retryAt);
  });

  it.each(['enable_updates_and_announcements', 'email'] as const)(
    "retries the email step whose member's %s can't be read",
    async function (failingKey) {
      const failing = buildEmailStep({ id: 'failing', member_id: 'failing-member' });
      const other = buildEmailStep({ id: 'other', member_id: 'other-member' });
      automationsApi.fetchAndLockSteps.resolves({ steps: [failing, other], nextStepReadyAt: null });
      loadMember.callsFake(async ({ id }) => {
        const member = buildMember({ email: `${id}@example.com` });
        if (id === 'failing-member') {
          const get = sinon.stub(member, 'get').callThrough();
          get.withArgs(failingKey).throws(new Error('read failed'));
        }
        return member;
      });

      await poll(options);

      assert.deepEqual(
        memberWelcomeEmailService.sendAutomationEmailBatch
          .getCalls()
          .map((call) => call.args[0].recipients.map(({ stepId }) => stepId)),
        [['other']],
      );
      assert.deepEqual(
        automationsApi.retryStep.getCalls().map((call) => call.args[0].id),
        ['failing'],
      );
      assert.deepEqual(finishedSteps, [other]);
    },
  );

  it("when the email settings can't be read, retries email steps and doesn't break wait steps", async function () {
    const nextReadyAt = new Date(Date.now() + 60 * 1000);
    const wait = buildWaitStep({ id: 'wait' });
    const emails = [buildEmailStep({ id: 'email-1' }), buildEmailStep({ id: 'email-2' })];
    automationsApi.fetchAndLockSteps.resolves({ steps: [wait, ...emails], nextStepReadyAt: null });
    nextReadyAts.set(wait.id, nextReadyAt);
    settingsCacheGet.withArgs('email_track_clicks').throws(new Error('settings unavailable'));

    await poll(options);

    sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
    assert.deepEqual(finishedSteps, [wait]);
    assert.deepEqual(
      automationsApi.retryStep
        .getCalls()
        .map((call) => call.args[0].id)
        .toSorted(),
      ['email-1', 'email-2'],
    );
    sinon.assert.calledOnceWithExactly(options.enqueueAnotherPollAt, nextReadyAt);
  });

  it('sends email if updates & announcements is unset and the member has newsletter subscriptions', async function () {
    const step = buildEmailStep();
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    loadMember.resolves(
      buildMember({
        enable_updates_and_announcements: null,
        newsletters: [{}],
      }),
    );

    await poll(options);

    sinon.assert.calledOnce(memberWelcomeEmailService.sendAutomationEmailBatch);
    assert.deepEqual(finishedSteps, [step]);
  });

  it('ends the automation run if updates & announcements is unset and the member has no newsletter subscriptions', async function () {
    const step = buildEmailStep();
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    loadMember.resolves(
      buildMember({
        enable_updates_and_announcements: null,
        newsletters: [],
      }),
    );

    await poll(options);

    sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
    sinon.assert.notCalled(automationsApi.recordEmailsSent);
    sinon.assert.calledOnceWithExactly(
      automationsApi.markStepTerminal,
      step,
      'member unsubscribed',
    );
    sinon.assert.notCalled(automationsApi.finishStepsAndEnqueueNext);
    sinon.assert.notCalled(options.enqueueAnotherPollAt);
  });

  it('defers all eligible emails until verification clears', async function () {
    const steps = ['first', 'second'].map((id) => buildEmailStep({ id }));
    memberWelcomeEmailService.getBatchSize.returns(1);
    options.isEmailVerificationRequired.onFirstCall().resolves(true);
    automationsApi.fetchAndLockSteps.resolves({ steps, nextStepReadyAt: null });

    await poll(options);

    const expectedRecheckAt = new Date('2026-01-01T12:30:00.000Z');
    sinon.assert.calledOnce(options.isEmailVerificationRequired);
    sinon.assert.calledTwice(automationsApi.deferStep);
    for (const step of steps) {
      sinon.assert.calledWithExactly(automationsApi.deferStep, step, expectedRecheckAt);
    }
    sinon.assert.calledOnceWithExactly(options.enqueueAnotherPollAt, expectedRecheckAt);
    sinon.assert.notCalled(automationsApi.retryStep);
    sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
    sinon.assert.notCalled(automationsApi.finishStepsAndEnqueueNext);

    await poll(options);

    sinon.assert.calledTwice(options.isEmailVerificationRequired);
    sinon.assert.calledTwice(memberWelcomeEmailService.sendAutomationEmailBatch);
    assert.deepEqual(finishedSteps, steps);
  });

  it('schedules an email verification recheck even if we fail to defer a step', async function () {
    options.isEmailVerificationRequired.resolves(true);
    automationsApi.fetchAndLockSteps.resolves({
      steps: [buildEmailStep()],
      nextStepReadyAt: null,
    });
    sinon.stub(logging, 'error');
    automationsApi.deferStep.rejects(new Error('Deferral failed'));

    await poll(options);

    sinon.assert.calledOnce(automationsApi.deferStep);

    sinon.assert.calledOnceWithExactly(
      options.enqueueAnotherPollAt,
      new Date('2026-01-01T12:30:00.000Z'),
    );
  });

  it('sends email revision content and enqueues the next step', async function () {
    const nextReadyAt = new Date(Date.now() + 60 * 1000);
    const step = buildEmailStep({ email_design_setting_id: 'design-id' });
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    nextReadyAts.set(step.id, nextReadyAt);

    await poll(options);

    sinon.assert.calledOnceWithExactly(
      memberWelcomeEmailService.sendAutomationEmailBatch,
      sinon.match({
        email: {
          designSettingId: 'design-id',
          lexical: step.email_lexical,
          subject: 'Welcome!',
        },
      }),
    );
    sinon.assert.calledOnceWithExactly(options.enqueueAnotherPollAt, nextReadyAt);
  });

  it('records the automated email recipient after sending email revision content', async function () {
    const step = buildEmailStep({
      automation_action_revision_id: 'revision-id',
    });
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    memberWelcomeEmailService.sendAutomationEmailBatch.callsFake(sendWithMessageIds);

    await poll(options);

    sinon.assert.calledOnceWithExactly(memberWelcomeEmailService.sendAutomationEmailBatch, {
      email: {
        designSettingId: null,
        lexical: step.email_lexical,
        subject: 'Welcome!',
      },
      automationActionRevisionId: 'revision-id',
      trackOpens: false,
      trackClicks: false,
      recipients: [
        {
          stepId: step.id,
          member: {
            email: 'member@example.com',
            name: 'Test Member',
            uuid: '00000000-0000-4000-8000-000000000001',
          },
        },
      ],
    });
    sinon.assert.calledOnceWithExactly(automationsApi.recordEmailsSent, [
      {
        automationActionRevisionId: 'revision-id',
        automationRunStepId: step.id,
        mailgunMessageId: `${step.id}.hash@mg.example.com`,
        memberEmail: 'member@example.com',
        memberId: 'member-id',
        memberName: 'Test Member',
        memberUuid: '00000000-0000-4000-8000-000000000001',
        trackClicks: false,
        trackOpens: false,
      },
    ]);
    sinon.assert.callOrder(
      memberWelcomeEmailService.sendAutomationEmailBatch,
      automationsApi.recordEmailsSent,
      automationsApi.finishStepsAndEnqueueNext,
      scheduleAutomationEmailAnalyticsJob,
    );
  });

  it('enables open tracking for the send and recipient when the setting is enabled', async function () {
    const step = buildEmailStep();
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    settingsCacheGet.withArgs('email_track_opens').returns(true);
    memberWelcomeEmailService.sendAutomationEmailBatch.callsFake(sendWithMessageIds);

    await poll(options);

    sinon.assert.calledOnceWithExactly(
      memberWelcomeEmailService.sendAutomationEmailBatch,
      sinon.match({
        trackOpens: true,
      }),
    );
    sinon.assert.calledOnceWithExactly(automationsApi.recordEmailsSent, [
      sinon.match({
        trackOpens: true,
      }),
    ]);
  });

  it('does not enable open tracking for the send and recipient when the setting is disabled', async function () {
    const step = buildEmailStep();
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    settingsCacheGet.withArgs('email_track_opens').returns(false);
    memberWelcomeEmailService.sendAutomationEmailBatch.callsFake(sendWithMessageIds);

    await poll(options);

    sinon.assert.calledOnceWithExactly(
      memberWelcomeEmailService.sendAutomationEmailBatch,
      sinon.match({
        trackOpens: false,
      }),
    );
    sinon.assert.calledOnceWithExactly(automationsApi.recordEmailsSent, [
      sinon.match({
        trackOpens: false,
      }),
    ]);
  });

  it('schedules the email analytics job once per poll', async function () {
    const steps = [buildEmailStep(), buildEmailStep(), buildEmailStep()];
    automationsApi.fetchAndLockSteps.resolves({ steps, nextStepReadyAt: null });
    memberWelcomeEmailService.sendAutomationEmailBatch.callsFake(sendWithMessageIds);

    await poll(options);

    sinon.assert.calledThrice(memberWelcomeEmailService.sendAutomationEmailBatch);
    sinon.assert.calledOnce(scheduleAutomationEmailAnalyticsJob);
  });

  it('does not schedule email analytics when the send has no Mailgun message ID', async function () {
    const step = buildEmailStep();
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });

    await poll(options);

    sinon.assert.notCalled(scheduleAutomationEmailAnalyticsJob);
  });

  it('snapshots enabled click tracking on the recipient', async function () {
    const step = buildEmailStep();
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    settingsCacheGet.withArgs('email_track_clicks').returns(true);

    await poll(options);

    sinon.assert.calledOnceWithExactly(automationsApi.recordEmailsSent, [
      sinon.match({
        automationRunStepId: step.id,
        trackClicks: true,
      }),
    ]);
    sinon.assert.calledOnceWithExactly(
      memberWelcomeEmailService.sendAutomationEmailBatch,
      sinon.match({
        trackClicks: true,
        automationActionRevisionId: step.automation_action_revision_id,
        recipients: [sinon.match({ stepId: step.id })],
      }),
    );
  });

  it('snapshots disabled click tracking on the recipient', async function () {
    const step = buildEmailStep();
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    settingsCacheGet.withArgs('email_track_clicks').returns(false);

    await poll(options);

    sinon.assert.calledOnceWithExactly(automationsApi.recordEmailsSent, [
      sinon.match({
        automationRunStepId: step.id,
        trackClicks: false,
      }),
    ]);
    sinon.assert.calledOnceWithExactly(
      memberWelcomeEmailService.sendAutomationEmailBatch,
      sinon.match({
        trackClicks: false,
        automationActionRevisionId: step.automation_action_revision_id,
        recipients: [sinon.match({ stepId: step.id })],
      }),
    );
  });

  it('records the automated email recipient without a Mailgun message ID when the send has none, such as without Mailgun', async function () {
    const step = buildEmailStep({
      automation_action_revision_id: 'revision-id',
    });
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    settingsCacheGet.withArgs('email_track_opens').returns(true);

    await poll(options);

    sinon.assert.calledOnceWithExactly(
      memberWelcomeEmailService.sendAutomationEmailBatch,
      sinon.match({
        trackOpens: true,
      }),
    );
    sinon.assert.calledOnceWithExactly(automationsApi.recordEmailsSent, [
      {
        automationActionRevisionId: 'revision-id',
        automationRunStepId: step.id,
        memberEmail: 'member@example.com',
        memberId: 'member-id',
        memberName: 'Test Member',
        memberUuid: '00000000-0000-4000-8000-000000000001',
        trackClicks: false,
        trackOpens: false,
      },
    ]);
    sinon.assert.callOrder(
      memberWelcomeEmailService.sendAutomationEmailBatch,
      automationsApi.recordEmailsSent,
      automationsApi.finishStepsAndEnqueueNext,
    );
  });

  it('does not retry the email send when recording the automated email recipient fails', async function () {
    const step = buildEmailStep();
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    automationsApi.recordEmailsSent.rejects(new Error('recipient persistence failed'));

    await poll(options);

    sinon.assert.calledOnce(memberWelcomeEmailService.sendAutomationEmailBatch);
    sinon.assert.calledOnce(automationsApi.recordEmailsSent);
    assert.deepEqual(finishedSteps, [step]);
    sinon.assert.notCalled(automationsApi.retryStep);
    sinon.assert.notCalled(automationsApi.markStepTerminal);
  });

  it('does not retry the email send when scheduling email analytics fails', async function () {
    const step = buildEmailStep();
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    memberWelcomeEmailService.sendAutomationEmailBatch.callsFake(sendWithMessageIds);
    scheduleAutomationEmailAnalyticsJob.rejects(new Error('email analytics scheduling failed'));

    await poll(options);

    sinon.assert.calledOnce(memberWelcomeEmailService.sendAutomationEmailBatch);
    sinon.assert.calledOnce(scheduleAutomationEmailAnalyticsJob);
    assert.deepEqual(finishedSteps, [step]);
    sinon.assert.notCalled(automationsApi.retryStep);
    sinon.assert.notCalled(automationsApi.markStepTerminal);
  });

  it('enqueues the earlier pending step instead of a later processed next step', async function () {
    const pendingReadyAt = new Date(Date.now() + 30 * 1000);
    const processedNextReadyAt = new Date(Date.now() + 60 * 1000);
    const step = buildWaitStep();
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: pendingReadyAt });
    nextReadyAts.set(step.id, processedNextReadyAt);

    await poll(options);

    sinon.assert.calledOnceWithExactly(options.enqueueAnotherPollAt, pendingReadyAt);
  });

  it('retries email send failures', async function () {
    const step = buildEmailStep({ step_attempts: 1 });
    const pollStart = Date.now();
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    memberWelcomeEmailService.sendAutomationEmailBatch.rejects(new Error('send failed'));

    await poll(options);

    const retryAt = automationsApi.retryStep.firstCall.args[1];
    assert.ok(Math.abs(retryAt.getTime() - (pollStart + RETRY_DELAY_MS)) < 2000);
    sinon.assert.calledOnceWithExactly(automationsApi.retryStep, step, retryAt);
    sinon.assert.calledOnceWithExactly(options.enqueueAnotherPollAt, retryAt);
  });

  it('logs native send errors unchanged', async function () {
    const step = buildEmailStep();
    const error = new Error('Mailgun request timed out');
    const logError = sinon.stub(logging, 'error');
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    memberWelcomeEmailService.sendAutomationEmailBatch.rejects(error);

    await poll(options);

    sinon.assert.calledOnceWithExactly(
      logError,
      {
        err: sinon.match.same(error),
        system: {
          event: 'automations.poll.step_execution_failed',
          step_id: step.id,
        },
      },
      `[AUTOMATIONS] Failed to execute automation step ${step.id}`,
    );
    sinon.assert.calledOnce(automationsApi.retryStep);
    sinon.assert.notCalled(automationsApi.finishStepsAndEnqueueNext);
  });

  it('logs Mailgun context without the email payload', async function () {
    const step = buildEmailStep();
    const error = new Error('Forbidden');
    const logError = sinon.stub(logging, 'error');
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    memberWelcomeEmailService.sendAutomationEmailBatch.rejects({
      error,
      messageData: { html: 'Private email content' },
    });

    await poll(options);

    sinon.assert.calledOnceWithExactly(
      logError,
      {
        err: sinon.match({ message: 'Mailgun error: Forbidden' }),
        system: {
          event: 'automations.poll.step_execution_failed',
          step_id: step.id,
        },
      },
      `[AUTOMATIONS] Failed to execute automation step ${step.id}`,
    );
    sinon.assert.calledOnce(automationsApi.retryStep);
    sinon.assert.notCalled(automationsApi.finishStepsAndEnqueueNext);
  });

  it('permanently fails email send failures at the attempt limit', async function () {
    const step = buildEmailStep({ step_attempts: 10 });
    automationsApi.fetchAndLockSteps.resolves({ steps: [step], nextStepReadyAt: null });
    memberWelcomeEmailService.sendAutomationEmailBatch.rejects(new Error('send failed'));

    await poll(options);

    sinon.assert.notCalled(automationsApi.retryStep);
    sinon.assert.calledOnceWithExactly(automationsApi.markStepTerminal, step, 'failed');
  });

  it('loads the members of every claimed step in one query, with the relations their checks need', async function () {
    const labelRule = {
      id: 'label-rule',
      automation_id: 'label-automation',
      created_at: new Date('2026-01-01T00:00:00Z'),
      trigger_type: 'label_added' as const,
      scope: null,
      product_id: null,
      label_id: 'label-id',
      direction: null,
    };
    const tierRule = {
      id: 'tier-rule',
      automation_id: 'tier-automation',
      created_at: new Date('2026-01-01T00:00:00Z'),
      trigger_type: 'paid_subscription_started' as const,
      scope: 'specific_paid_tier' as const,
      product_id: 'gold',
      direction: null,
    };
    const steps = [
      buildWaitStep({
        id: 'label',
        member_id: 'label-member',
        automation_trigger_rules: [labelRule],
      }),
      buildWaitStep({ id: 'tier', member_id: 'tier-member', automation_trigger_rules: [tierRule] }),
      buildEmailStep({ id: 'email', member_id: 'email-member' }),
      buildEmailStep({ id: 'same-member', member_id: 'email-member' }),
      buildWaitStep({
        id: 'inactive',
        member_id: 'inactive-member',
        automation_status: 'inactive',
      }),
      buildWaitStep({ id: 'over-limit', member_id: 'over-limit-member', step_attempts: 11 }),
    ];
    automationsApi.fetchAndLockSteps.resolves({ steps, nextStepReadyAt: null });

    await poll(options);

    assert.equal(memberQueries.length, 1);
    assert.deepEqual(memberQueries[0].ids.toSorted(), [
      'email-member',
      'label-member',
      'tier-member',
    ]);
    assert.deepEqual(memberQueries[0].withRelated.toSorted(), [
      'labels',
      'newsletters',
      'products',
    ]);
  });

  it('does not query members when no claimed step needs one', async function () {
    automationsApi.fetchAndLockSteps.resolves({
      steps: [buildWaitStep({ automation_status: 'inactive' }), buildWaitStep({ member_id: null })],
      nextStepReadyAt: null,
    });

    await poll(options);

    assert.deepEqual(memberQueries, []);
    sinon.assert.calledTwice(automationsApi.markStepTerminal);
  });

  it('leaves steps locked and logs each when their members cannot be loaded', async function () {
    const steps = [buildWaitStep({ id: 'wait' }), buildEmailStep({ id: 'email' })];
    const inactive = buildWaitStep({ id: 'inactive', automation_status: 'inactive' });
    automationsApi.fetchAndLockSteps.resolves({
      steps: [...steps, inactive],
      nextStepReadyAt: null,
    });
    loadMember.rejects(new Error('database unavailable'));
    const logError = sinon.stub(logging, 'error');

    await poll(options);

    assert.deepEqual(
      logError
        .getCalls()
        .map((call) => loggedEvent(call.args[0]))
        .toSorted(),
      [
        ['automations.poll.step_failed', 'email'],
        ['automations.poll.step_failed', 'wait'],
      ],
    );
    sinon.assert.calledOnceWithExactly(
      automationsApi.markStepTerminal,
      inactive,
      'automation disabled',
    );
    sinon.assert.notCalled(memberWelcomeEmailService.sendAutomationEmailBatch);
    sinon.assert.notCalled(automationsApi.retryStep);
    sinon.assert.notCalled(automationsApi.finishStepsAndEnqueueNext);
  });

  describe('batched email sends', function () {
    // Each step has its own member, whose address is given by the step's member_id.
    const buildSendStep = (id: string, revisionId: string, attrs: Partial<SendEmailStep> = {}) =>
      buildEmailStep({
        id,
        member_id: `${id}@example.com`,
        automation_action_revision_id: revisionId,
        email_subject: `Subject for ${revisionId}`,
        ...attrs,
      });

    const sentRecipients = (call: sinon.SinonSpyCall<Parameters<SendAutomationEmailBatch>>) =>
      call.args[0].recipients.map(({ stepId, member }) => `${stepId}:${member.email}`);

    beforeEach(function () {
      loadMember.callsFake(async ({ id }) => buildMember({ email: id }));
    });

    it('sends one call per action revision', async function () {
      const steps = [
        buildSendStep('a1', 'revision-a', { priority: 20 }),
        buildSendStep('b1', 'revision-b'),
        buildSendStep('a2', 'revision-a', { priority: 10 }),
        buildWaitStep({ id: 'wait' }),
        buildSendStep('b2', 'revision-b'),
      ];
      automationsApi.fetchAndLockSteps.resolves({ steps, nextStepReadyAt: null });

      await poll(options);

      const calls = memberWelcomeEmailService.sendAutomationEmailBatch.getCalls();
      assert.equal(calls.length, 2);
      assert.deepEqual(calls.map(sentRecipients), [
        ['a1:a1@example.com', 'a2:a2@example.com'],
        ['b1:b1@example.com', 'b2:b2@example.com'],
      ]);
      assert.deepEqual(
        calls.map((call) => [call.args[0].automationActionRevisionId, call.args[0].email.subject]),
        [
          ['revision-a', 'Subject for revision-a'],
          ['revision-b', 'Subject for revision-b'],
        ],
      );
      // Each call's steps, and the wait steps, finish together.
      assert.deepEqual(
        automationsApi.finishStepsAndEnqueueNext
          .getCalls()
          .map((call) => call.args[0].map(({ id }) => id))
          .toSorted(),
        [['a1', 'a2'], ['b1', 'b2'], ['wait']],
      );
      assert.deepEqual(
        automationsApi.recordEmailsSent
          .getCalls()
          .map((call) => call.args[0].map(({ automationRunStepId }) => automationRunStepId))
          .toSorted(),
        [
          ['a1', 'a2'],
          ['b1', 'b2'],
        ],
      );
    });

    it('puts repeated email addresses into another batch for the same revision', async function () {
      const steps = [
        buildSendStep('first', 'revision-a', { member_id: 'Same@example.com' }),
        buildSendStep('other', 'revision-a'),
        buildSendStep('second', 'revision-a', { member_id: 'same@EXAMPLE.com' }),
        buildSendStep('third', 'revision-a', { member_id: 'same@example.com' }),
      ];
      automationsApi.fetchAndLockSteps.resolves({ steps, nextStepReadyAt: null });

      await poll(options);

      assert.deepEqual(
        memberWelcomeEmailService.sendAutomationEmailBatch.getCalls().map(sentRecipients),
        [
          ['first:Same@example.com', 'other:other@example.com'],
          ['second:same@EXAMPLE.com'],
          ['third:same@example.com'],
        ],
      );
    });

    it('splits a revision into calls no larger than the batch size', async function () {
      memberWelcomeEmailService.getBatchSize.returns(2);
      const steps = ['s1', 's2', 's3', 's4', 's5'].map((id) => buildSendStep(id, 'revision-a'));
      automationsApi.fetchAndLockSteps.resolves({ steps, nextStepReadyAt: null });

      await poll(options);

      assert.deepEqual(
        memberWelcomeEmailService.sendAutomationEmailBatch
          .getCalls()
          .map((call) => call.args[0].recipients.map(({ stepId }) => stepId)),
        [['s1', 's2'], ['s3', 's4'], ['s5']],
      );
    });

    it("retries every step of a failed call, which doesn't affect the steps of the other calls", async function () {
      const failed = [buildSendStep('a1', 'revision-a'), buildSendStep('a2', 'revision-a')];
      const sent = [buildSendStep('b1', 'revision-b'), buildSendStep('b2', 'revision-b')];
      automationsApi.fetchAndLockSteps.resolves({
        steps: [failed[0], sent[0], failed[1], sent[1]],
        nextStepReadyAt: null,
      });
      const sendError = new Error('Mailgun rejected the batch');
      memberWelcomeEmailService.sendAutomationEmailBatch.callsFake(async (batch) => {
        if (batch.automationActionRevisionId === 'revision-a') {
          throw sendError;
        }
        return await sendWithMessageIds(batch);
      });

      await poll(options);

      assert.deepEqual(
        automationsApi.retryStep.getCalls().map((call) => call.args[0].id),
        ['a1', 'a2'],
      );
      assert.deepEqual(
        recordedEmails().map(({ automationRunStepId }) => automationRunStepId),
        ['b1', 'b2'],
      );
      assert.deepEqual(
        finishedSteps.map(({ id }) => id),
        ['b1', 'b2'],
      );
      sinon.assert.notCalled(automationsApi.markStepTerminal);
      sinon.assert.calledOnce(scheduleAutomationEmailAnalyticsJob);
    });

    it('records each step with its own Message-Id and retries only a step whose finish fails', async function () {
      const steps = [buildSendStep('s1', 'revision-a'), buildSendStep('s2', 'revision-a')];
      automationsApi.fetchAndLockSteps.resolves({ steps, nextStepReadyAt: null });
      memberWelcomeEmailService.sendAutomationEmailBatch.callsFake(sendWithMessageIds);
      finishFailures.add(steps[0].id);

      await poll(options);

      sinon.assert.calledOnce(memberWelcomeEmailService.sendAutomationEmailBatch);
      assert.deepEqual(
        recordedEmails().map((recipient) => [
          recipient.automationRunStepId,
          recipient.memberEmail,
          recipient.mailgunMessageId,
        ]),
        [
          ['s1', 's1@example.com', 's1.hash@mg.example.com'],
          ['s2', 's2@example.com', 's2.hash@mg.example.com'],
        ],
      );
      assert.deepEqual(
        automationsApi.retryStep.getCalls().map((call) => call.args[0].id),
        ['s1'],
      );
    });

    it('records sent emails one at a time when recording them together fails, without retrying any', async function () {
      const steps = ['s1', 's2', 's3'].map((id) => buildSendStep(id, 'revision-a'));
      automationsApi.fetchAndLockSteps.resolves({ steps, nextStepReadyAt: null });
      automationsApi.recordEmailsSent.callsFake(async (sent) => {
        if (sent.length > 1 || sent[0]?.automationRunStepId === 's2') {
          throw new Error('recipient persistence failed');
        }
      });
      const logError = sinon.stub(logging, 'error');

      await poll(options);

      sinon.assert.calledOnce(memberWelcomeEmailService.sendAutomationEmailBatch);
      assert.deepEqual(
        automationsApi.recordEmailsSent
          .getCalls()
          .map((call) => call.args[0].map(({ automationRunStepId }) => automationRunStepId)),
        [['s1', 's2', 's3'], ['s1'], ['s2'], ['s3']],
      );
      assert.deepEqual(
        logError.getCalls().map((call) => loggedEvent(call.args[0])),
        [
          ['automations.poll.batch_recipient_persistence_failed', undefined],
          ['automations.poll.recipient_persistence_failed', 's2'],
        ],
      );
      assert.deepEqual(finishedSteps, steps);
      sinon.assert.notCalled(automationsApi.retryStep);
    });

    it('retries only a step the sender returned no result for', async function () {
      const steps = [buildSendStep('s1', 'revision-a'), buildSendStep('s2', 'revision-a')];
      automationsApi.fetchAndLockSteps.resolves({ steps, nextStepReadyAt: null });
      memberWelcomeEmailService.sendAutomationEmailBatch.callsFake(async (batch) => {
        const results = await sendWithMessageIds(batch);
        results.delete('s1');
        return results;
      });

      await poll(options);

      assert.deepEqual(
        recordedEmails().map(({ automationRunStepId }) => automationRunStepId),
        ['s2'],
      );
      assert.deepEqual(
        finishedSteps.map(({ id }) => id),
        ['s2'],
      );
      assert.deepEqual(
        automationsApi.retryStep.getCalls().map((call) => call.args[0].id),
        ['s1'],
      );
    });

    it('never sends to steps that fail their checks', async function () {
      const steps = [
        buildSendStep('eligible', 'revision-a'),
        buildSendStep('unsubscribed', 'revision-a'),
        buildSendStep('inactive', 'revision-a', { automation_status: 'inactive' }),
        buildSendStep('missing', 'revision-a'),
      ];
      loadMember.callsFake(async ({ id }) => {
        if (id === 'missing@example.com') {
          return null;
        }
        return buildMember({
          email: id,
          enable_updates_and_announcements: id !== 'unsubscribed@example.com',
        });
      });
      automationsApi.fetchAndLockSteps.resolves({ steps, nextStepReadyAt: null });

      await poll(options);

      assert.deepEqual(
        memberWelcomeEmailService.sendAutomationEmailBatch.getCalls().map(sentRecipients),
        [['eligible:eligible@example.com']],
      );
      assert.deepEqual(
        automationsApi.markStepTerminal
          .getCalls()
          .map(({ args: [step, status] }) => `${step.id}:${status}`)
          .toSorted(),
        [
          'inactive:automation disabled',
          'missing:member unsubscribed',
          'unsubscribed:member unsubscribed',
        ],
      );
    });
  });
});
