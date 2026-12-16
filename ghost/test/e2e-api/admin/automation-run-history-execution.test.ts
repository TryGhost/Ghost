import { describe, it, beforeAll, beforeEach, afterEach } from 'vitest';
import type { Knex } from 'knex';
import type { AutomationRunHistory } from '../../../core/server/services/automations/automations-repository';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import ObjectId from 'bson-objectid';
import sinon from 'sinon';
import errors from '@tryghost/errors';
import logging from '@tryghost/logging';
// @ts-expect-error This module lacks type definitions.
import models from '../../../core/server/models';
import { createDatabaseAutomationsRepository } from '../../../core/server/services/automations/database-automations-repository';
import { createDatabaseAutomationsRepository2 } from '../../../core/server/services/automations/database-automations-repository-2';
import { createAutomationsApi2 } from '../../../core/server/services/automations/automations-api-2';
import urlUtils from '../../../core/shared/url-utils';
import { poll } from '../../../core/server/services/automations/poll';
import { MAX_ATTEMPTS } from '../../../core/server/services/automations/constants';
import { MEMBER_WELCOME_EMAIL_SLUGS } from '../../../core/server/services/member-welcome-emails/constants';
import membersService from '../../../core/server/services/members';
import {
  setupEmailVerificationUtils,
  restoreEmailVerificationUtils,
} from '../../utils/email-verification-utils';
import { agentProvider, configUtils, fixtureManager, mockManager } from '../../utils/e2e-framework';
import {
  setupAutomationsFixture,
  cleanupAutomationsFixture,
} from '../../utils/automations-fixtures';
import { reloadHostLimits } from '../../utils/host-limits-utils';

const db: Knex = models.Base.knex;

describe('Automation run history from the execution', function () {
  let agent: Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;
  let clock: sinon.SinonFakeTimers;
  let repository: ReturnType<typeof createDatabaseAutomationsRepository>;
  let automationsApi2: ReturnType<typeof createAutomationsApi2<Knex | Knex.Transaction>>;
  let member: {
    id: string;
    name: string;
    email: string;
    uuid: string;
    transient_id: string;
    status: string;
    enable_updates_and_announcements: boolean;
    created_at: Date;
  };
  let automationId: string;
  let runId: string;
  let labelId: string | undefined;
  let pollOptions: {
    automationsApi: Parameters<typeof poll>[0]['automationsApi'];
    enqueueAnotherPollAt: sinon.SinonStub;
    scheduleAutomationEmailAnalyticsJob: sinon.SinonStub;
    memberWelcomeEmailService: {
      getBatchSize: sinon.SinonStub;
      sendAutomationEmailBatch: sinon.SinonStub;
    };
    isEmailVerificationRequired: () => Promise<boolean>;
  };

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users');
    await agent.loginAsOwner();
  });

  beforeEach(async function () {
    await setupAutomationsFixture();
    labelId = undefined;
    sinon.stub(logging, 'error');
    clock = sinon.useFakeTimers({ now: new Date('2026-09-14T12:00:00Z'), toFake: ['Date'] });
    member = {
      id: ObjectId().toHexString(),
      name: 'Execution member',
      email: 'execution@example.com',
      uuid: randomUUID(),
      transient_id: ObjectId().toHexString(),
      status: 'free',
      enable_updates_and_announcements: true,
      created_at: new Date(),
    };
    await db('members').insert(member);
    repository = createDatabaseAutomationsRepository({ knex: db });
    automationsApi2 = createAutomationsApi2({
      repository: createDatabaseAutomationsRepository2({ knex: db }),
      enforceActivationLimit: async () => {},
      fakeWaitHoursMultiplier: null,
      getActivationLimit: () => null,
      getSiteId: () => 'site-a',
      getTinybirdClient: () => null,
      graphDependencies: {
        defaultEmailDesignSlug: 'default',
        formatEmailLexical: (lexical) => lexical,
      },
      labs: { isSet: () => true },
      domainEvents: { dispatch: () => {} },
      urlUtils,
      validateEmailLexical: async () => true,
    });
    pollOptions = {
      automationsApi: { ...repository, ...automationsApi2 },
      enqueueAnotherPollAt: sinon.stub(),
      scheduleAutomationEmailAnalyticsJob: sinon.stub().resolves(),
      memberWelcomeEmailService: {
        getBatchSize: sinon.stub().returns(1000),
        sendAutomationEmailBatch: sinon
          .stub()
          .callsFake(
            async ({ recipients }: { recipients: { stepId: string }[] }) =>
              new Map(
                recipients.map(({ stepId }) => [
                  stepId,
                  { mailgunMessageId: `${stepId}@history.example.com` },
                ]),
              ),
          ),
      },
      isEmailVerificationRequired: sinon.stub().resolves(false),
    };
    const automation = await db('automations')
      .where('slug', MEMBER_WELCOME_EMAIL_SLUGS.free)
      .first();
    automationId = automation.id;
  });

  async function enrollFreeMember() {
    await automationsApi2.notify({
      eventName: 'membership_started',
      source: 'member' as const,
      memberId: member.id,
      memberStatus: 'free',
      previousMemberStatus: null,
      memberTierIds: [],
    });
    await loadRun();
  }

  async function loadRun() {
    const run = await db('automation_runs')
      .where({ automation_id: automationId, member_id: member.id })
      .first();
    assert.ok(run);
    runId = run.id;
  }

  afterEach(async function () {
    clock.restore();
    sinon.restore();
    mockManager.restore();
    await cleanupAutomationsFixture();
    await db('members').where('id', member.id).del();
    if (labelId) {
      await db('labels').where('id', labelId).del();
    }
  });

  async function readHistory(): Promise<AutomationRunHistory> {
    const { body } = await agent.get(`automations/${automationId}/runs/${runId}`).expectStatus(200);
    return body.automation_run_history[0];
  }

  async function pollAt(date: string) {
    clock.setSystemTime(new Date(date));
    await poll(pollOptions);
  }

  it('pauses an automation email until verification clears', async function () {
    await enrollFreeMember();
    await pollAt('2026-09-16T12:00:00Z');
    pollOptions.isEmailVerificationRequired = sinon
      .stub()
      .resolves(false)
      .onFirstCall()
      .resolves(true);
    await pollAt('2026-09-16T12:00:01Z');
    const held = await readHistory();
    assert.equal(held.steps.length, 2);
    assert.equal(held.steps[1].status, 'pending');
    assert.equal(held.steps[1].email_sent_at, null);
    await pollAt('2026-09-17T12:00:00Z');
    const resumed = await readHistory();
    assert.equal(resumed.steps[1].id, held.steps[1].id);
    assert.equal(resumed.steps[2].ready_at, '2026-09-20T12:00:00.000Z');
    sinon.assert.calledOnce(pollOptions.memberWelcomeEmailService.sendAutomationEmailBatch);
  });

  it('puts the site under review when recent removed recipients exceed the threshold', async function ({
    onTestFinished,
  }) {
    const { receivedWebhookRequests } = await setupEmailVerificationUtils({
      adminThreshold: 2,
      apiThreshold: 2,
      removedRecipientsThreshold: 1,
    });
    onTestFinished(restoreEmailVerificationUtils);

    const cutoff = new Date('2026-08-15T12:00:00Z'); // Exactly 30 days before the fake clock.
    const recipient = (id: string, createdAt: Date) => ({
      id,
      member_id: ObjectId().toHexString(),
      member_uuid: randomUUID(),
      member_email: id + '@example.com',
      created_at: createdAt,
    });
    const boundary = recipient(
      ObjectId.createFromTime(cutoff.getTime() / 1000).toHexString(),
      cutoff,
    );
    const first = recipient(ObjectId().toHexString(), new Date());
    const second = recipient(ObjectId().toHexString(), new Date());
    onTestFinished(async () => {
      await db('automated_email_recipients')
        .whereIn('id', [boundary.id, first.id, second.id])
        .del();
    });
    await db('automated_email_recipients').insert([boundary, first]);
    assert.equal(
      await membersService.verificationTrigger.checkVerificationRequired({ emailSend: true }),
      false,
      'The send exactly at the cutoff is outside the verification window',
    );
    await db('automated_email_recipients').insert(second);

    pollOptions.isEmailVerificationRequired = () =>
      membersService.verificationTrigger.checkVerificationRequired({ emailSend: true });
    await enrollFreeMember();
    await pollAt('2026-09-16T12:00:00Z');
    await pollAt('2026-09-16T12:00:01Z');

    assert.equal(receivedWebhookRequests.length, 1);
    assert.equal(receivedWebhookRequests[0].body.method, 'removed_recipients');
    assert.equal(await membersService.verificationTrigger.checkVerificationRequired(), true);
    assert.equal((await readHistory()).steps[1].status, 'pending');
    sinon.assert.notCalled(pollOptions.memberWelcomeEmailService.sendAutomationEmailBatch);
  });

  it("doesn't care about the member limit when sending emails", async function ({
    onTestFinished,
  }) {
    onTestFinished(async () => {
      await configUtils.restore();
      await reloadHostLimits();
    });

    configUtils.set('hostSettings:limits', { members: { max: 0 } });
    const limits = await reloadHostLimits();

    // The check newsletters run before sending, which held automation emails before
    await assert.rejects(limits.errorIfIsOverLimit('members'), errors.HostLimitError);
    pollOptions.isEmailVerificationRequired = () =>
      membersService.verificationTrigger.checkVerificationRequired({ emailSend: true });
    await enrollFreeMember();
    await pollAt('2026-09-16T12:00:00Z');
    await pollAt('2026-09-16T12:00:01Z');
    const sent = await readHistory();
    assert.equal(sent.steps[1].status, 'finished');
    assert.equal(sent.steps[1].email_sent_at, '2026-09-16T12:00:01.000Z');
    sinon.assert.calledOnce(pollOptions.memberWelcomeEmailService.sendAutomationEmailBatch);
  });

  it('exposes queued waits, successful sends and later delivery as a run progresses to completion', async function () {
    await enrollFreeMember();
    const queued = await readHistory();
    assert.equal(queued.status, 'in_progress');
    assert.equal(queued.steps.length, 1);
    assert.equal(queued.steps[0].action.type, 'wait');
    assert.equal(queued.steps[0].status, 'pending');
    assert.equal(queued.steps[0].ready_at, '2026-09-16T12:00:00.000Z');
    assert.equal(queued.steps[0].finished_at, null);

    await pollAt('2026-09-16T12:00:00Z');
    const readyToSend = await readHistory();
    assert.equal(readyToSend.steps[0].status, 'finished');
    assert.equal(readyToSend.steps[0].finished_at, '2026-09-16T12:00:00.000Z');
    assert.equal(readyToSend.steps[1].action.type, 'send_email');
    assert.equal(readyToSend.steps[1].status, 'pending');
    assert.equal(readyToSend.steps[1].email_sent_at, null);

    await pollAt('2026-09-16T12:00:01Z');
    const sent = await readHistory();
    const email = sent.steps[1];
    assert.equal(sent.status, 'in_progress');
    assert.equal(email.status, 'finished');
    assert.equal(email.email_sent_at, '2026-09-16T12:00:01.000Z');
    assert.equal(email.email_delivered_at, null);
    assert.equal(sent.steps[2].action.type, 'wait');
    assert.equal(sent.steps[2].ready_at, '2026-09-19T12:00:01.000Z');
    assert.equal(sent.steps[2].status, 'pending');

    const recipient = await db('automated_email_recipients')
      .where('automation_run_step_id', email.id)
      .first();
    clock.setSystemTime(new Date('2026-09-16T12:00:04Z'));
    await automationsApi2.trackEmailDeliveredAndOpened(
      new Map([
        [
          recipient.id,
          {
            automationActionRevisionId: email.automation_action_revision_id,
            deliveredAt: new Date('2026-09-16T12:00:04Z'),
          },
        ],
      ]),
    );
    const delivered = await readHistory();
    assert.equal(delivered.status, 'in_progress');
    assert.deepEqual(delivered.steps[1], {
      ...email,
      email_delivered_at: '2026-09-16T12:00:04.000Z',
    });

    await pollAt('2026-09-19T12:00:01Z');
    await pollAt('2026-09-19T12:00:02Z');
    const completed = await readHistory();
    assert.equal(completed.status, 'completed');
    assert.equal(completed.steps.length, 4);
    assert.ok(completed.steps.every((step: { status: string }) => step.status === 'finished'));
    assert.equal(completed.steps[3].email_sent_at, '2026-09-19T12:00:02.000Z');
    sinon.assert.calledTwice(pollOptions.memberWelcomeEmailService.sendAutomationEmailBatch);
  });

  it('preserves the send timestamp and later failure timestamp when advancing the run fails', async function () {
    await enrollFreeMember();
    await pollAt('2026-09-16T12:00:00Z');
    const pendingEmail = (await readHistory()).steps[1];
    // Start at the final allowed attempt; the poller still acquires the lock
    // and records both the successful send and the terminal failure itself.
    await db('automation_run_steps')
      .where('id', pendingEmail.id)
      .update({ step_attempts: MAX_ATTEMPTS - 1 });
    sinon.stub(pollOptions.automationsApi, 'finishStepAndEnqueueNext').callsFake(async () => {
      clock.setSystemTime(new Date('2026-09-16T12:00:06Z'));
      throw new Error('Could not enqueue the next action');
    });

    await pollAt('2026-09-16T12:00:01Z');
    const history = await readHistory();
    assert.equal(history.status, 'exited_early');
    assert.equal(history.failed, true);
    assert.equal(history.steps.length, 2);
    assert.equal(history.steps[1].status, 'failed');
    assert.equal(history.steps[1].email_sent_at, '2026-09-16T12:00:01.000Z');
    assert.equal(history.steps[1].email_delivered_at, null);
    assert.equal(history.steps[1].finished_at, '2026-09-16T12:00:06.000Z');
    sinon.assert.calledOnce(pollOptions.memberWelcomeEmailService.sendAutomationEmailBatch);
  });

  it('retains a deleted member’s pending run and then exposes the poller’s exit without sending', async function () {
    await enrollFreeMember();
    await db('members').where('id', member.id).del();
    const pending = await readHistory();
    assert.equal(pending.member, null);
    assert.equal(pending.status, 'in_progress');

    await pollAt('2026-09-16T12:00:00Z');
    const stopped = await readHistory();
    assert.equal(stopped.member, null);
    assert.equal(stopped.status, 'exited_early');
    assert.equal(stopped.failed, false);
    assert.equal(stopped.steps.length, 1);
    assert.equal(stopped.steps[0].status, 'member unsubscribed');
    assert.equal(stopped.steps[0].finished_at, '2026-09-16T12:00:00.000Z');
    sinon.assert.notCalled(pollOptions.memberWelcomeEmailService.sendAutomationEmailBatch);
  });

  it('records an early exit when the trigger label is removed during a wait', async function () {
    const label = await models.Label.add({ name: 'Execution trigger label' });
    labelId = label.id;
    await db('automation_trigger_rules')
      .where('automation_id', automationId)
      .update({ trigger_type: 'label_added', label_id: label.id });
    await agent
      .put(`members/${member.id}/`)
      .body({ members: [{ labels: [{ id: label.id, name: label.get('name') }] }] })
      .expectStatus(200);
    await automationsApi2.notify({
      eventName: 'label_added',
      labelId: label.id,
      memberIds: [member.id],
      isBulk: false,
    });
    await loadRun();
    const waiting = await readHistory();
    assert.equal(waiting.status, 'in_progress');
    assert.equal(waiting.steps[0].status, 'pending');

    clock.setSystemTime(new Date('2026-09-15T12:00:00Z'));
    await agent
      .put(`members/${member.id}/`)
      .body({ members: [{ labels: [] }] })
      .expectStatus(200);
    await pollAt('2026-09-16T12:00:00Z');
    await pollAt('2026-09-16T12:00:01Z');

    const stopped = await readHistory();
    assert.equal(stopped.status, 'exited_early');
    assert.equal(stopped.failed, false);
    assert.equal(stopped.steps.length, 1);
    assert.equal(stopped.steps[0].status, 'member label removed');
    assert.equal(stopped.steps[0].finished_at, '2026-09-16T12:00:00.000Z');
    sinon.assert.notCalled(pollOptions.memberWelcomeEmailService.sendAutomationEmailBatch);
  });
});
