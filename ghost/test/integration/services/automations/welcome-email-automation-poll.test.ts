import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import ObjectId from 'bson-objectid';
import sinon from 'sinon';
import { vi } from 'vitest';
import logging from '@tryghost/logging';
import DatabaseInfo from '@tryghost/database-info';

import { mockSystemTime } from '../../../utils/clock-utils';
import { transactionsWaitingOn } from '../../../utils/lock-waits';
// @ts-expect-error Test utilities currently lack type definitions.
import testUtils from '../../../utils';
import { welcomeEmailAutomationPoll } from '../../../../core/server/services/automations/welcome-email-automation-poll';
import { MEMBER_WELCOME_EMAIL_SLUGS } from '../../../../core/server/services/member-welcome-emails/constants';
// @ts-expect-error Models currently lack type definitions.
import { Member, WelcomeEmailAutomationRun } from '../../../../core/server/models';
const dbUtils = require('../../../utils/db-utils');

const RETRY_DELAY_MS = 10 * 60 * 1000;
const LOCK_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_RUNS_PER_BATCH = 100;

type DatabaseValue = string | number | boolean | Date | null;
type DatabaseRow = Record<string, DatabaseValue>;
type MemberRow = {
  id: string;
  uuid: string;
  email: string;
};
type EmailDesignSettingRow = {
  id: string;
};
type AutomationRow = {
  id: string;
};
type AutomatedEmailRow = {
  id: string;
};
type RunRow = {
  id: string;
};
type SendOptions = {
  member: {
    name: string | null | undefined;
    email: string;
    uuid: string;
  };
  memberStatus: 'free' | 'paid';
};

type PollOptions = {
  memberWelcomeEmailService: {
    loadMemberWelcomeEmails: sinon.SinonStub<[], Promise<void>>;
    send: sinon.SinonStub<[SendOptions], Promise<void>>;
  };
  enqueueAnotherPollAt: sinon.SinonStub<[Readonly<Date>], unknown>;
};

describe('welcome email automations poll', function () {
  let options: PollOptions;
  let clock: sinon.SinonFakeTimers;

  beforeAll(async function () {
    // Files share a database within a worker; start from the default fixtures.
    await dbUtils.reset({ truncate: true });
    await testUtils.setup('default')();
  });

  beforeEach(async function () {
    await cleanupTables();

    clock = mockSystemTime(new Date('2026-04-12T12:00:00.000Z'));

    options = {
      memberWelcomeEmailService: {
        loadMemberWelcomeEmails: sinon.stub<[], Promise<void>>().resolves(),
        send: sinon.stub<[SendOptions], Promise<void>>().resolves(),
      },
      enqueueAnotherPollAt: sinon.stub<[Readonly<Date>], unknown>(),
    };
  });

  afterEach(async function () {
    sinon.restore();
    await cleanupTables();
  });

  async function cleanupTables() {
    await testUtils.knex('automated_email_recipients').del();
    await testUtils.knex('welcome_email_automation_runs').del();
    await testUtils.knex('welcome_email_automated_emails').del();
    await testUtils.knex('automations').del();
    await testUtils.knex('members').del();
    await testUtils
      .knex('email_design_settings')
      .where('slug', 'like', 'default-automated-email-%')
      .del();
  }

  async function insert<T extends object>(table: string, attrs: T): Promise<T> {
    await testUtils.knex(table).insert(attrs);
    return attrs;
  }

  async function createMember(attrs: DatabaseRow = {}): Promise<MemberRow> {
    const currentTime = new Date();
    return insert('members', {
      id: ObjectId().toHexString(),
      uuid: crypto.randomUUID(),
      transient_id: crypto.randomUUID(),
      email: `member-${ObjectId().toHexString()}@example.com`,
      status: 'free',
      name: 'Test Member',
      enable_comment_notifications: true,
      email_count: 0,
      email_opened_count: 0,
      email_disabled: false,
      created_at: currentTime,
      updated_at: currentTime,
      ...attrs,
    });
  }

  async function createEmailDesignSetting(attrs: DatabaseRow = {}): Promise<EmailDesignSettingRow> {
    const currentTime = new Date();
    return insert('email_design_settings', {
      id: ObjectId().toHexString(),
      slug: `default-automated-email-${ObjectId().toHexString()}`,
      background_color: 'light',
      header_background_color: 'transparent',
      show_header_icon: true,
      show_header_title: true,
      button_color: 'accent',
      button_corners: 'rounded',
      button_style: 'fill',
      link_color: 'accent',
      link_style: 'underline',
      body_font_category: 'sans_serif',
      title_font_category: 'sans_serif',
      title_font_weight: 'bold',
      image_corners: 'square',
      show_badge: true,
      created_at: currentTime,
      updated_at: currentTime,
      ...attrs,
    });
  }

  async function createAutomation(attrs: DatabaseRow = {}): Promise<AutomationRow> {
    const currentTime = new Date();
    return insert('automations', {
      id: ObjectId().toHexString(),
      status: 'active',
      name: `Automation ${ObjectId().toHexString()}`,
      slug: MEMBER_WELCOME_EMAIL_SLUGS.free,
      created_at: currentTime,
      updated_at: currentTime,
      ...attrs,
    });
  }

  async function createAutomatedEmail(attrs: DatabaseRow = {}): Promise<AutomatedEmailRow> {
    const emailDesignSetting = attrs.email_design_setting_id
      ? null
      : await createEmailDesignSetting();
    const currentTime = new Date();
    return insert('welcome_email_automated_emails', {
      id: ObjectId().toHexString(),
      welcome_email_automation_id: attrs.welcome_email_automation_id,
      next_welcome_email_automated_email_id: null,
      delay_days: 0,
      subject: 'Welcome!',
      lexical: null,
      sender_name: null,
      sender_email: null,
      sender_reply_to: null,
      email_design_setting_id: attrs.email_design_setting_id ?? emailDesignSetting?.id ?? null,
      created_at: currentTime,
      updated_at: currentTime,
      ...attrs,
    });
  }

  async function createRun(attrs: DatabaseRow = {}): Promise<RunRow> {
    const currentTime = new Date();
    return insert('welcome_email_automation_runs', {
      id: ObjectId().toHexString(),
      welcome_email_automation_id: attrs.welcome_email_automation_id,
      member_id: attrs.member_id,
      next_welcome_email_automated_email_id: attrs.next_welcome_email_automated_email_id ?? null,
      ready_at: attrs.ready_at ?? currentTime,
      step_started_at: attrs.step_started_at ?? null,
      step_attempts: attrs.step_attempts ?? 0,
      exit_reason: attrs.exit_reason ?? null,
      created_at: currentTime,
      updated_at: currentTime,
      ...attrs,
    });
  }

  async function readRun(id: string) {
    return await testUtils.knex('welcome_email_automation_runs').where({ id }).first();
  }

  async function readTrackedRecipients(): Promise<{ member_email: string }[]> {
    return await testUtils.knex('automated_email_recipients').select().orderBy('id');
  }

  it('does nothing if no runs exist in database', async function () {
    await welcomeEmailAutomationPoll(options);

    sinon.assert.notCalled(options.memberWelcomeEmailService.loadMemberWelcomeEmails);
    sinon.assert.notCalled(options.memberWelcomeEmailService.send);
    sinon.assert.notCalled(options.enqueueAnotherPollAt);
    assert.deepEqual(await readTrackedRecipients(), []);
  });

  it('sends nothing but enqueues future poll if no runs are ready now', async function () {
    const automation = await createAutomation();
    const automatedEmail = await createAutomatedEmail({
      welcome_email_automation_id: automation.id,
    });
    const member = await createMember();

    // Not ready yet. Floor to seconds because MySQL DATETIME has no ms precision.
    const futureReadyAt = new Date(Date.now() + 60 * 1000);
    futureReadyAt.setMilliseconds(0);
    await createRun({
      welcome_email_automation_id: automation.id,
      member_id: member.id,
      next_welcome_email_automated_email_id: automatedEmail.id,
      ready_at: futureReadyAt,
    });

    // No next email
    await createRun({
      welcome_email_automation_id: automation.id,
      member_id: member.id,
      next_welcome_email_automated_email_id: null,
      ready_at: new Date(Date.now() - 60 * 1000),
    });

    // Started but still locked
    await createRun({
      welcome_email_automation_id: automation.id,
      member_id: member.id,
      next_welcome_email_automated_email_id: automatedEmail.id,
      ready_at: new Date(Date.now() - 60 * 1000),
      step_started_at: new Date(Date.now() - LOCK_TIMEOUT_MS + 60 * 1000),
    });

    await welcomeEmailAutomationPoll(options);

    sinon.assert.notCalled(options.memberWelcomeEmailService.loadMemberWelcomeEmails);
    sinon.assert.notCalled(options.memberWelcomeEmailService.send);
    sinon.assert.calledWith(options.enqueueAnotherPollAt, futureReadyAt);
    assert.deepEqual(await readTrackedRecipients(), []);
  });

  it('loads and sends emails, then marks their jobs finished', async function () {
    const freeAutomation = await createAutomation({
      slug: MEMBER_WELCOME_EMAIL_SLUGS.free,
    });
    const freeAutomatedEmail = await createAutomatedEmail({
      welcome_email_automation_id: freeAutomation.id,
    });
    const paidAutomation = await createAutomation({
      slug: MEMBER_WELCOME_EMAIL_SLUGS.paid,
    });
    const paidAutomatedEmail = await createAutomatedEmail({
      welcome_email_automation_id: paidAutomation.id,
    });
    const member1 = await createMember({
      email: 'member1@example.com',
      name: 'Member One',
    });
    const member2 = await createMember({
      email: 'member2@example.com',
      name: 'Member Two',
      status: 'paid',
    });

    const run1 = await createRun({
      welcome_email_automation_id: freeAutomation.id,
      member_id: member1.id,
      next_welcome_email_automated_email_id: freeAutomatedEmail.id,
      ready_at: new Date(Date.now() - 1000),
    });
    const run2 = await createRun({
      welcome_email_automation_id: paidAutomation.id,
      member_id: member2.id,
      next_welcome_email_automated_email_id: paidAutomatedEmail.id,
      ready_at: new Date(Date.now() - 1000),
    });

    await welcomeEmailAutomationPoll(options);

    sinon.assert.calledOnce(options.memberWelcomeEmailService.loadMemberWelcomeEmails);

    sinon.assert.calledWith(
      options.memberWelcomeEmailService.send,
      sinon.match({
        member: {
          name: 'Member One',
          email: 'member1@example.com',
          uuid: member1.uuid,
        },
        memberStatus: 'free',
      }),
    );
    sinon.assert.calledWith(
      options.memberWelcomeEmailService.send,
      sinon.match({
        member: {
          name: 'Member Two',
          email: 'member2@example.com',
          uuid: member2.uuid,
        },
        memberStatus: 'paid',
      }),
    );

    const updatedRun1 = await readRun(run1.id);
    assert.equal(updatedRun1.exit_reason, 'finished');
    assert.equal(updatedRun1.next_welcome_email_automated_email_id, null);
    assert.equal(updatedRun1.ready_at, null);
    assert.equal(updatedRun1.step_started_at, null);
    assert.equal(updatedRun1.step_attempts, 0);

    const updatedRun2 = await readRun(run2.id);
    assert.equal(updatedRun2.exit_reason, 'finished');
    assert.equal(updatedRun2.next_welcome_email_automated_email_id, null);
    assert.equal(updatedRun2.ready_at, null);
    assert.equal(updatedRun2.step_started_at, null);
    assert.equal(updatedRun2.step_attempts, 0);

    const recipients = await readTrackedRecipients();
    const memberEmails = recipients.map((r) => r.member_email);
    assert.equal(memberEmails.length, 2);
    assert(memberEmails.includes('member1@example.com'));
    assert(memberEmails.includes('member2@example.com'));
  });

  it('requests retry if email send fails', async function () {
    const automation = await createAutomation({
      slug: MEMBER_WELCOME_EMAIL_SLUGS.paid,
    });
    const automatedEmail = await createAutomatedEmail({
      welcome_email_automation_id: automation.id,
    });
    const member = await createMember({
      email: 'retry@example.com',
      name: 'Retry Member',
      status: 'paid',
    });
    const run = await createRun({
      welcome_email_automation_id: automation.id,
      member_id: member.id,
      next_welcome_email_automated_email_id: automatedEmail.id,
      ready_at: new Date(Date.now() - 1000),
    });
    const sendError = new Error('send failed');
    options.memberWelcomeEmailService.send.rejects(sendError);

    // The rejected send hits processRun's catch block and logs an expected
    // error. Stub the logger so we can assert that path fired instead of
    // spamming stdout.
    const errorLog = sinon.stub(logging, 'error');

    // poll() computes retryAt = Date.now() + RETRY_DELAY_MS internally; the clock
    // is frozen, so compare against pollStart + RETRY_DELAY_MS (a small bracket
    // absorbs MySQL's whole-second flooring of the persisted ready_at).
    const pollStart = Date.now();
    await welcomeEmailAutomationPoll(options);

    sinon.assert.calledOnce(options.memberWelcomeEmailService.loadMemberWelcomeEmails);
    sinon.assert.calledOnce(options.memberWelcomeEmailService.send);
    sinon.assert.calledOnce(errorLog);

    const enqueuedAt = options.enqueueAnotherPollAt.firstCall.args[0];
    const enqueuedDrift = Math.abs(enqueuedAt.getTime() - (pollStart + RETRY_DELAY_MS));
    assert.ok(
      enqueuedDrift < 2000,
      `enqueueAnotherPollAt should be ~RETRY_DELAY_MS after pollStart (drift: ${enqueuedDrift}ms)`,
    );

    const updatedRun = await readRun(run.id);
    assert.equal(updatedRun.exit_reason, null);
    assert.equal(updatedRun.step_started_at, null);
    assert.equal(updatedRun.next_welcome_email_automated_email_id, automatedEmail.id);
    assert.equal(updatedRun.step_attempts, 1);

    const readyAt =
      updatedRun.ready_at instanceof Date
        ? updatedRun.ready_at.getTime()
        : Date.parse(updatedRun.ready_at.replace(' ', 'T') + 'Z');
    const readyAtDrift = Math.abs(readyAt - (pollStart + RETRY_DELAY_MS));
    assert.ok(
      readyAtDrift < 2000,
      `ready_at should be ~RETRY_DELAY_MS after pollStart (drift: ${readyAtDrift}ms)`,
    );
  });

  it('rolls back tracked recipient if marking run finished fails', async function () {
    const automation = await createAutomation();
    const automatedEmail = await createAutomatedEmail({
      welcome_email_automation_id: automation.id,
    });
    const member = await createMember();
    const run = await createRun({
      welcome_email_automation_id: automation.id,
      member_id: member.id,
      next_welcome_email_automated_email_id: automatedEmail.id,
      ready_at: new Date(Date.now() - 1000),
    });

    const originalEdit = WelcomeEmailAutomationRun.edit;
    sinon.stub(WelcomeEmailAutomationRun, 'edit').callsFake(async function (
      attrs: DatabaseRow,
      ...args: unknown[]
    ) {
      if (attrs.exit_reason === 'finished') {
        throw new Error('mark finished failed');
      }
      return originalEdit.call(WelcomeEmailAutomationRun, attrs, ...args);
    });

    // The failed edit hits processRun's catch block and logs an expected
    // error. Stub the logger so we can assert that path fired instead of
    // spamming stdout.
    const errorLog = sinon.stub(logging, 'error');

    const pollStart = Date.now();
    await welcomeEmailAutomationPoll(options);

    sinon.assert.calledOnce(options.memberWelcomeEmailService.send);
    sinon.assert.calledOnce(errorLog);
    const enqueuedAt = options.enqueueAnotherPollAt.firstCall.args[0];
    const enqueuedDrift = Math.abs(enqueuedAt.getTime() - (pollStart + RETRY_DELAY_MS));
    assert.ok(
      enqueuedDrift < 2000,
      `enqueueAnotherPollAt should be ~RETRY_DELAY_MS after pollStart (drift: ${enqueuedDrift}ms)`,
    );

    const updatedRun = await readRun(run.id);
    assert.equal(updatedRun.exit_reason, null);
    assert.equal(updatedRun.step_started_at, null);
    assert.equal(updatedRun.next_welcome_email_automated_email_id, automatedEmail.id);
    assert.equal(updatedRun.step_attempts, 1);
    assert.deepEqual(await readTrackedRecipients(), []);
  });

  it('marks a run permanently failed if on final attempt', async function () {
    const automation = await createAutomation();
    const automatedEmail = await createAutomatedEmail({
      welcome_email_automation_id: automation.id,
    });
    const member = await createMember();
    const run = await createRun({
      welcome_email_automation_id: automation.id,
      member_id: member.id,
      next_welcome_email_automated_email_id: automatedEmail.id,
      ready_at: new Date(Date.now() - 1000),
      step_attempts: 10,
    });
    const sendError = new Error('send failed');
    options.memberWelcomeEmailService.send.rejects(sendError);

    await welcomeEmailAutomationPoll(options);

    sinon.assert.notCalled(options.memberWelcomeEmailService.send);
    sinon.assert.notCalled(options.enqueueAnotherPollAt);

    const updatedRun = await readRun(run.id);
    assert.equal(updatedRun.exit_reason, 'email send failed');
    assert.equal(updatedRun.next_welcome_email_automated_email_id, null);
    assert.equal(updatedRun.ready_at, null);
    assert.equal(updatedRun.step_started_at, null);
    assert.equal(updatedRun.step_attempts, 0);
  });

  it('bails if the automation is disabled', async function () {
    const automation = await createAutomation({
      status: 'inactive',
    });
    const automatedEmail = await createAutomatedEmail({
      welcome_email_automation_id: automation.id,
    });
    const member = await createMember();
    const run = await createRun({
      welcome_email_automation_id: automation.id,
      member_id: member.id,
      next_welcome_email_automated_email_id: automatedEmail.id,
      ready_at: new Date(Date.now() - 1000),
    });

    await welcomeEmailAutomationPoll(options);

    sinon.assert.notCalled(options.memberWelcomeEmailService.send);
    sinon.assert.notCalled(options.enqueueAnotherPollAt);
    assert.deepEqual(await readTrackedRecipients(), []);

    const updatedRun = await readRun(run.id);
    assert.equal(updatedRun.exit_reason, 'automation disabled');
    assert.equal(updatedRun.next_welcome_email_automated_email_id, null);
    assert.equal(updatedRun.ready_at, null);
    assert.equal(updatedRun.step_started_at, null);
    assert.equal(updatedRun.step_attempts, 0);
  });

  it('does not send email if member is deleted mid-run (race condition)', async function () {
    const automation = await createAutomation();
    const automatedEmail = await createAutomatedEmail({
      welcome_email_automation_id: automation.id,
    });
    const member = await createMember();
    const run = await createRun({
      welcome_email_automation_id: automation.id,
      member_id: member.id,
      next_welcome_email_automated_email_id: automatedEmail.id,
      ready_at: new Date(Date.now() - 1000),
    });

    // Simulate race: member (and run, via cascade) deleted while run is being processed
    const originalFindOne = Member.findOne;
    sinon.stub(Member, 'findOne').callsFake(async function (...args: unknown[]) {
      await testUtils.knex('members').where({ id: member.id }).del();
      return originalFindOne.call(Member, ...args);
    });

    await welcomeEmailAutomationPoll(options);

    sinon.assert.notCalled(options.memberWelcomeEmailService.send);
    sinon.assert.notCalled(options.enqueueAnotherPollAt);
    assert.equal(await readRun(run.id), undefined);
    assert.deepEqual(await readTrackedRecipients(), []);
  });

  it('bails out if member status has changed since the run was created', async function () {
    const automation = await createAutomation({
      slug: MEMBER_WELCOME_EMAIL_SLUGS.free,
    });
    const automatedEmail = await createAutomatedEmail({
      welcome_email_automation_id: automation.id,
    });
    const member = await createMember({
      status: 'free',
    });
    const run = await createRun({
      welcome_email_automation_id: automation.id,
      member_id: member.id,
      next_welcome_email_automated_email_id: automatedEmail.id,
      ready_at: new Date(Date.now() - 1000),
    });

    await testUtils.knex('members').where({ id: member.id }).update({
      status: 'paid',
      updated_at: new Date(),
    });

    await welcomeEmailAutomationPoll(options);

    sinon.assert.notCalled(options.memberWelcomeEmailService.send);
    sinon.assert.notCalled(options.enqueueAnotherPollAt);
    assert.deepEqual(await readTrackedRecipients(), []);

    const updatedRun = await readRun(run.id);
    assert.equal(updatedRun.exit_reason, 'member changed status');
    assert.equal(updatedRun.next_welcome_email_automated_email_id, null);
    assert.equal(updatedRun.ready_at, null);
    assert.equal(updatedRun.step_started_at, null);
    assert.equal(updatedRun.step_attempts, 0);
  });

  it('allows the paid welcome email to be sent to a gift member', async function () {
    const automation = await createAutomation({
      slug: MEMBER_WELCOME_EMAIL_SLUGS.paid,
    });
    const automatedEmail = await createAutomatedEmail({
      welcome_email_automation_id: automation.id,
    });
    const member = await createMember({
      email: 'gift-member@example.com',
      name: 'Gift Member',
      status: 'gift',
    });
    const run = await createRun({
      welcome_email_automation_id: automation.id,
      member_id: member.id,
      next_welcome_email_automated_email_id: automatedEmail.id,
      ready_at: new Date(Date.now() - 1000),
    });

    await welcomeEmailAutomationPoll(options);

    sinon.assert.calledWith(
      options.memberWelcomeEmailService.send,
      sinon.match({
        member: {
          name: 'Gift Member',
          email: 'gift-member@example.com',
          uuid: member.uuid,
        },
        memberStatus: 'paid',
      }),
    );

    const updatedRun = await readRun(run.id);
    assert.equal(updatedRun.exit_reason, 'finished');
    assert.equal(updatedRun.next_welcome_email_automated_email_id, null);

    const recipients = await readTrackedRecipients();
    assert.equal(recipients.length, 1);
    assert.equal(recipients[0].member_email, 'gift-member@example.com');
  });

  it('fails if run stored with more attempts than now supported', async function () {
    const automation = await createAutomation();
    const automatedEmail = await createAutomatedEmail({
      welcome_email_automation_id: automation.id,
    });
    const member = await createMember();
    const run = await createRun({
      welcome_email_automation_id: automation.id,
      member_id: member.id,
      next_welcome_email_automated_email_id: automatedEmail.id,
      ready_at: new Date(Date.now() - 1000),
      step_attempts: 99,
    });

    await welcomeEmailAutomationPoll(options);

    sinon.assert.notCalled(options.memberWelcomeEmailService.send);

    const updatedRun = await readRun(run.id);
    assert.equal(updatedRun.exit_reason, 'email send failed');
    assert.equal(updatedRun.next_welcome_email_automated_email_id, null);
    assert.equal(updatedRun.ready_at, null);
    assert.equal(updatedRun.step_started_at, null);
    assert.equal(updatedRun.step_attempts, 0);
  });

  it('dispatches another poll event when batch size reaches limit', async function () {
    const automation = await createAutomation();
    const automatedEmail = await createAutomatedEmail({
      welcome_email_automation_id: automation.id,
    });
    const member = await createMember();
    for (let i = 0; i < MAX_RUNS_PER_BATCH + 3; i += 1) {
      await createRun({
        welcome_email_automation_id: automation.id,
        member_id: member.id,
        next_welcome_email_automated_email_id: automatedEmail.id,
        ready_at: new Date(Date.now() - 1000),
      });
    }

    const beforePoll = new Date();

    await welcomeEmailAutomationPoll(options);

    sinon.assert.callCount(options.memberWelcomeEmailService.send, MAX_RUNS_PER_BATCH);
    sinon.assert.calledOnceWithExactly(
      options.enqueueAnotherPollAt,
      sinon.match((date) => date instanceof Date && date <= new Date() && date >= beforePoll),
    );
  });

  it('takes a run again when it was started longer ago than the lock timeout', async function () {
    const automation = await createAutomation();
    const automatedEmail = await createAutomatedEmail({
      welcome_email_automation_id: automation.id,
    });
    const member = await createMember();
    const run = await createRun({
      welcome_email_automation_id: automation.id,
      member_id: member.id,
      next_welcome_email_automated_email_id: automatedEmail.id,
      ready_at: new Date(Date.now() - LOCK_TIMEOUT_MS - 120 * 1000),
      step_started_at: new Date(Date.now() - LOCK_TIMEOUT_MS - 60 * 1000),
      step_attempts: 1,
    });

    await welcomeEmailAutomationPoll(options);

    sinon.assert.calledOnce(options.memberWelcomeEmailService.send);
    assert.equal((await readRun(run.id)).exit_reason, 'finished');
  });

  // Starts polls and waits until `count` of them have read the due runs. On
  // MySQL, it then waits until `lockWaits` transactions in all wait for the
  // runs' row locks: a poll sends its locking read just after the read returns,
  // so releasing the locks any earlier lets that poll skip the queue.
  const waitForDueRunReads = async (
    count: number,
    startPolls: () => void,
    lockWaits = count,
  ): Promise<void> => {
    const allReadsFinished = Promise.withResolvers<void>();
    const timeout = setTimeout(
      () => allReadsFinished.reject(new Error('Polls did not read the due runs')),
      10_000,
    );
    let readCount = 0;
    const onKnexQueryResponse = (_response: unknown, query: { sql: string }) => {
      if (!query.sql.includes('from `welcome_email_automation_runs` as `r`')) {
        return;
      }
      readCount += 1;
      if (readCount === count) {
        allReadsFinished.resolve();
      }
    };
    testUtils.knex.on('query-response', onKnexQueryResponse);

    try {
      startPolls();
      await allReadsFinished.promise;
    } finally {
      clearTimeout(timeout);
      testUtils.knex.removeListener('query-response', onKnexQueryResponse);
    }

    if (DatabaseInfo.isMySQL(testUtils.knex)) {
      await vi.waitFor(
        async () =>
          assert.equal(
            await transactionsWaitingOn(testUtils.knex, 'welcome_email_automation_runs'),
            lockWaits,
          ),
        { timeout: 10_000, interval: 10 },
      );
    }
  };

  it('sends each due email once when two polls run at the same moment', async function () {
    const automation = await createAutomation();
    const automatedEmail = await createAutomatedEmail({
      welcome_email_automation_id: automation.id,
    });
    const runs = [];
    for (let i = 0; i < 3; i += 1) {
      const member = await createMember();
      runs.push(
        await createRun({
          welcome_email_automation_id: automation.id,
          member_id: member.id,
          next_welcome_email_automated_email_id: automatedEmail.id,
          ready_at: new Date(Date.now() - 1000),
        }),
      );
    }

    // Holding the runs until both polls have read them makes the overlap certain.
    const holder = await testUtils.knex.transaction();
    await holder('welcome_email_automation_runs').select('id').forUpdate();
    let polls: Promise<unknown> = Promise.resolve();
    try {
      await waitForDueRunReads(2, () => {
        polls = Promise.all([
          welcomeEmailAutomationPoll(options),
          welcomeEmailAutomationPoll(options),
        ]);
      });
    } finally {
      await holder.commit();
    }
    await polls;

    sinon.assert.callCount(options.memberWelcomeEmailService.send, runs.length);
    assert.equal((await readTrackedRecipients()).length, runs.length);
    for (const run of runs) {
      assert.equal((await readRun(run.id)).exit_reason, 'finished');
    }
  });

  it('polls again when a full batch is partly taken by another poll', async function () {
    const automation = await createAutomation();
    const automatedEmail = await createAutomatedEmail({
      welcome_email_automation_id: automation.id,
    });
    const member = await createMember();
    const createRunReadyAt = async (readyAt: Date) =>
      await createRun({
        welcome_email_automation_id: automation.id,
        member_id: member.id,
        next_welcome_email_automated_email_id: automatedEmail.id,
        ready_at: readyAt,
      });
    for (let i = 0; i < MAX_RUNS_PER_BATCH - 1; i += 1) {
      await createRunReadyAt(new Date(Date.now() - 1000));
    }
    await createRunReadyAt(new Date(Date.now() + 60 * 1000));
    await createRunReadyAt(new Date(Date.now() + 60 * 1000));

    const holder = await testUtils.knex.transaction();
    await holder('welcome_email_automation_runs').select('id').forUpdate();
    const polls: Promise<void>[] = [];
    try {
      await waitForDueRunReads(1, () => {
        polls.push(welcomeEmailAutomationPoll(options));
      });
      clock.tick(2 * 60 * 1000);
      await waitForDueRunReads(
        1,
        () => {
          polls.push(welcomeEmailAutomationPoll(options));
        },
        2,
      );
    } finally {
      await holder.commit();
    }
    await Promise.all(polls);

    sinon.assert.calledOnce(options.enqueueAnotherPollAt);

    await welcomeEmailAutomationPoll(options);

    sinon.assert.callCount(options.memberWelcomeEmailService.send, MAX_RUNS_PER_BATCH + 1);
  });
});
