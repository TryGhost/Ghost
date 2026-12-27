import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import ObjectId from 'bson-objectid';
import sinon from 'sinon';
import { knex } from '../../../../core/server/data/db';
import { buildRecipientMessageId } from '../../../../core/server/lib/mailgun/mailgun-recipient-message-id';
import {
  AUTOMATION_EMAIL_TAG,
  DEFAULT_EMAIL_DESIGN_SETTING_SLUG,
} from '../../../../core/server/services/member-welcome-emails/constants';

// Share the service instances and stubbed prototypes with Ghost's CommonJS boot.
const loadCommonJS = createRequire(__filename);
const { agentProvider }: typeof import('../../../utils/e2e-framework') = loadCommonJS(
  '../../../utils/e2e-framework',
);
const { Queries }: typeof import('../../../../core/server/services/email-analytics/lib/queries') =
  loadCommonJS('../../../../core/server/services/email-analytics/lib/queries');
const { getAutomations }: typeof import('../../../../core/server/services/email-analytics') =
  loadCommonJS('../../../../core/server/services/email-analytics');
const {
  recordEmailSent: persistEmailSent,
}: typeof import('../../../../core/server/services/automations/automations-api') = loadCommonJS(
  '../../../../core/server/services/automations/automations-api',
);

type MailgunEvent = ReturnType<typeof mailgunEvent>;
type MailgunEventOptions = {
  type: 'delivered' | 'opened';
  messageId: string;
  recipientEmail: string;
  timestamp?: Date;
  tags?: string[];
};
type NormalizedEvent = { type: string; providerId: string; timestamp: Date };
type MailgunFetchOptions = { event: string; tags?: string; begin?: number; end?: number };
type MailgunClient = {
  normalizeEvent(event: MailgunEvent): NormalizedEvent | null;
  fetchEvents(
    options: MailgunFetchOptions,
    batchHandler: (events: NormalizedEvent[]) => Promise<void>,
  ): Promise<unknown>;
};
const MailgunClient: { prototype: MailgunClient } = loadCommonJS(
  '../../../../core/server/lib/mailgun/mailgun-client',
);

type Recipient = {
  id: string;
  automation_run_step_id: string;
  mailgun_message_id: string;
  member_email: string;
  delivered_at: Date | string | null;
  opened_at: Date | string | null;
};

type Revision = { id: string; action_id: string };

// Every event we hand back to the pipeline is dated here. The fetch window
// starts at the stubbed cursor (see getLastEventTimestamp below) and ends a few
// minutes before now, so any fixed past date inside that window works.
const EVENT_DATE = new Date('2024-01-01T00:00:00.000Z');

function mailgunEvent({
  type,
  messageId,
  recipientEmail,
  timestamp = EVENT_DATE,
  tags = [AUTOMATION_EMAIL_TAG],
}: MailgunEventOptions) {
  return {
    id: ObjectId().toHexString(),
    event: type,
    recipient: recipientEmail,
    tags,
    message: {
      headers: {
        'message-id': `<${messageId}>`,
      },
    },
    timestamp: timestamp.getTime() / 1000,
  };
}

function clearInMemoryCursors() {
  for (const fetchData of Object.values(getAutomations().service.getStatus())) {
    delete fetchData.lastEventTimestamp;
    delete fetchData.lastBegin;
  }
}

describe('Automation email analytics', function () {
  let mailgunEvents: MailgunEvent[] = [];
  let emailDesignSettingId: string;

  beforeAll(async function () {
    sinon.stub(Queries.prototype, 'getLastEventTimestamp').resolves(new Date(2000, 0, 1));
    // Same reason, for the cursor fetchMissing starts from.
    sinon.stub(Queries.prototype, 'getLastJobRunTimestamp').resolves(new Date(2000, 0, 1));

    await agentProvider.getAdminAPIAgent();

    const emailDesignSetting = await knex<{ id: string }>('email_design_settings')
      .where('slug', DEFAULT_EMAIL_DESIGN_SETTING_SLUG)
      .first('id');
    assert.ok(
      emailDesignSetting,
      `expected the ${DEFAULT_EMAIL_DESIGN_SETTING_SLUG} design setting to exist`,
    );
    emailDesignSettingId = emailDesignSetting.id;

    sinon.stub(MailgunClient.prototype, 'fetchEvents').callsFake(async function (
      this: MailgunClient,
      mailgunOptions,
      batchHandler,
    ) {
      const wantedTags = (mailgunOptions.tags ?? '')
        .split(' OR ')
        .map((clause) => clause.replace(/[()"]/g, '').split(' AND '));
      const wantedEventTypes = mailgunOptions.event.split(' OR ');
      const matching = mailgunEvents.filter((event) => {
        return (
          (!mailgunOptions.tags ||
            wantedTags.some((tags) => tags.every((tag) => event.tags.includes(tag)))) &&
          wantedEventTypes.includes(event.event) &&
          (mailgunOptions.begin === undefined || event.timestamp >= mailgunOptions.begin) &&
          (mailgunOptions.end === undefined || event.timestamp <= mailgunOptions.end)
        );
      });
      const normalized = matching.map(this.normalizeEvent).filter((event) => event !== null);
      return normalized.length ? [await batchHandler(normalized)] : [];
    });
  });

  afterAll(function () {
    sinon.restore();
  });

  beforeEach(async function () {
    mailgunEvents = [];
    clearInMemoryCursors();
    await cleanupTables();
  });

  afterEach(async function () {
    await cleanupTables();
  });

  async function cleanupTables() {
    await knex('automated_email_recipients').del();
    await knex('automation_run_steps').del();
    await knex('automation_runs').del();
    await knex('automation_action_revisions').del();
    await knex('automation_actions').del();
    await knex('automations').del();
    await knex('members').del();
  }

  async function insert<T extends object>(table: string, attrs: T) {
    await knex(table).insert(attrs);
    return attrs;
  }

  async function createMember() {
    const now = new Date();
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
      created_at: now,
      updated_at: now,
    });
  }

  async function createRunStep({
    revision,
    member,
  }: {
    revision: Revision;
    member: { id: string; email: string };
  }) {
    const now = new Date();
    const action = await knex<{ id: string; automation_id: string }>('automation_actions')
      .where('id', revision.action_id)
      .first();
    assert.ok(action, `expected action ${revision.action_id} to exist`);

    const run = await insert('automation_runs', {
      id: ObjectId().toHexString(),
      automation_id: action.automation_id,
      member_id: member.id,
      member_email: member.email,
      created_at: now,
      updated_at: now,
    });

    return await insert('automation_run_steps', {
      id: ObjectId().toHexString(),
      automation_run_id: run.id,
      automation_action_revision_id: revision.id,
      ready_at: now,
      created_at: now,
      updated_at: now,
    });
  }

  async function createSendEmailRevision() {
    const now = new Date();
    const uniqueSuffix = ObjectId().toHexString();

    const automation = await insert('automations', {
      id: ObjectId().toHexString(),
      status: 'active',
      name: `Automation ${uniqueSuffix}`,
      slug: `automation-${uniqueSuffix}`,
      created_at: now,
      updated_at: now,
    });
    const action = await insert('automation_actions', {
      id: ObjectId().toHexString(),
      automation_id: automation.id,
      type: 'send_email',
      created_at: now,
      updated_at: now,
    });
    return insert('automation_action_revisions', {
      id: ObjectId().toHexString(),
      action_id: action.id,
      created_at: now,
      email_subject: 'Welcome!',
      email_lexical: '{"root":{"children":[]}}',
      email_design_setting_id: emailDesignSettingId,
      email_sent_count: 0,
      email_opened_count: 0,
    });
  }

  async function recordEmailSent({
    revision,
    mailgunMessageId,
    trackClicks = true,
    trackOpens = true,
  }: {
    revision: Revision;
    mailgunMessageId: string;
    trackClicks?: boolean;
    trackOpens?: boolean;
  }) {
    const member = await createMember();
    const step = await createRunStep({ revision, member });
    await persistEmailSent({
      automationActionRevisionId: revision.id,
      automationRunStepId: step.id,
      mailgunMessageId,
      memberEmail: member.email,
      memberId: member.id,
      memberName: member.name,
      memberUuid: member.uuid,
      trackClicks,
      trackOpens,
    });
    const recipient = await knex<Recipient>('automated_email_recipients')
      .where('mailgun_message_id', mailgunMessageId)
      .first();
    assert.ok(recipient, `expected a recipient for message ${mailgunMessageId}`);
    return recipient;
  }

  async function readRecipient(id: string) {
    const recipient = await knex<Recipient>('automated_email_recipients').where({ id }).first();
    assert.ok(recipient, `expected recipient ${id} to exist`);
    return recipient;
  }

  async function readRevision(id: string) {
    const revision = await knex<{ id: string; email_opened_count: number }>(
      'automation_action_revisions',
    )
      .where({ id })
      .first();
    assert.ok(revision, `expected revision ${id} to exist`);
    return revision;
  }

  function assertDateEqual(actual: Date | string | null, expected: Date, message: string) {
    assert.ok(actual, `${message}: expected a date, got ${actual}`);
    assert.equal(new Date(actual).toUTCString(), expected.toUTCString(), message);
  }

  it('records delivered events against the automated email recipient', async function () {
    const revision = await createSendEmailRevision();
    const messageId = 'delivered-message-id@mg.example.com';
    const recipient = await recordEmailSent({ revision, mailgunMessageId: messageId });

    assert.equal(recipient.delivered_at, null);

    mailgunEvents = [
      mailgunEvent({
        type: 'delivered',
        messageId,
        recipientEmail: recipient.member_email,
      }),
    ];

    const eventCount = await getAutomations().fetchLatestNonOpenedEvents();
    assert.equal(eventCount, 1);

    const updated = await readRecipient(recipient.id);
    assertDateEqual(
      updated.delivered_at,
      EVENT_DATE,
      'delivered_at should match the Mailgun event timestamp',
    );
    assert.equal(updated.opened_at, null, 'a delivered event should not set opened_at');
  });

  it('records opened events and counts the open against the revision', async function () {
    const revision = await createSendEmailRevision();
    const messageId = 'opened-message-id@mg.example.com';
    const recipient = await recordEmailSent({ revision, mailgunMessageId: messageId });

    mailgunEvents = [
      mailgunEvent({
        type: 'opened',
        messageId,
        recipientEmail: recipient.member_email,
      }),
    ];

    const eventCount = await getAutomations().fetchLatestOpenedEvents();
    assert.equal(eventCount, 1);

    const updated = await readRecipient(recipient.id);
    assertDateEqual(
      updated.opened_at,
      EVENT_DATE,
      'opened_at should match the Mailgun event timestamp',
    );

    const updatedRevision = await readRevision(revision.id);
    assert.equal(updatedRevision.email_opened_count, 1);
  });

  it('keeps the earliest timestamp when a message has several events', async function () {
    const revision = await createSendEmailRevision();
    const messageId = 'repeated-message-id@mg.example.com';
    const recipient = await recordEmailSent({ revision, mailgunMessageId: messageId });

    const laterDate = new Date(EVENT_DATE.getTime() + 60 * 60 * 1000);

    // Deliberately out of order: the later open is listed first.
    mailgunEvents = [
      mailgunEvent({
        type: 'opened',
        messageId,
        recipientEmail: recipient.member_email,
        timestamp: laterDate,
      }),
      mailgunEvent({
        type: 'opened',
        messageId,
        recipientEmail: recipient.member_email,
        timestamp: EVENT_DATE,
      }),
    ];

    const eventCount = await getAutomations().fetchLatestOpenedEvents();
    assert.equal(eventCount, 2);

    const updated = await readRecipient(recipient.id);
    assertDateEqual(updated.opened_at, EVENT_DATE, 'opened_at should be the earliest open');

    const updatedRevision = await readRevision(revision.id);
    assert.equal(
      updatedRevision.email_opened_count,
      1,
      'a recipient that opens twice is still one opener',
    );
  });

  it('counts every recipient of a revision that opens', async function () {
    const revision = await createSendEmailRevision();
    const first = await recordEmailSent({
      revision,
      mailgunMessageId: 'opener-one@mg.example.com',
    });
    const second = await recordEmailSent({
      revision,
      mailgunMessageId: 'opener-two@mg.example.com',
    });

    mailgunEvents = [
      mailgunEvent({
        type: 'opened',
        messageId: 'opener-one@mg.example.com',
        recipientEmail: first.member_email,
      }),
      mailgunEvent({
        type: 'opened',
        messageId: 'opener-two@mg.example.com',
        recipientEmail: second.member_email,
      }),
    ];

    await getAutomations().fetchLatestOpenedEvents();

    const updatedRevision = await readRevision(revision.id);
    assert.equal(updatedRevision.email_opened_count, 2);
  });

  it('does not count an open again when a later job refetches it', async function () {
    const revision = await createSendEmailRevision();
    const messageId = 'refetched-message-id@mg.example.com';
    const recipient = await recordEmailSent({ revision, mailgunMessageId: messageId });

    mailgunEvents = [
      mailgunEvent({
        type: 'opened',
        messageId,
        recipientEmail: recipient.member_email,
      }),
    ];

    await getAutomations().fetchLatestOpenedEvents();
    assert.equal((await readRevision(revision.id)).email_opened_count, 1);

    // fetchMissing keeps its own cursor and sweeps a window overlapping the
    // one the opened job already covered, so it sees this open a second time.
    const refetchedCount = await getAutomations().fetchMissing();
    assert.equal(refetchedCount, 1, 'the missing-events job should see the same open again');

    assert.equal(
      (await readRevision(revision.id)).email_opened_count,
      1,
      'the open should only count once',
    );
    assertDateEqual(
      (await readRecipient(recipient.id)).opened_at,
      EVENT_DATE,
      'opened_at should be unchanged',
    );
  });

  it('routes events to the right recipient and ignores unknown message ids', async function () {
    const revision = await createSendEmailRevision();
    const otherRevision = await createSendEmailRevision();
    const first = await recordEmailSent({ revision, mailgunMessageId: 'first@mg.example.com' });
    const second = await recordEmailSent({
      revision: otherRevision,
      mailgunMessageId: 'second@mg.example.com',
    });

    mailgunEvents = [
      mailgunEvent({
        type: 'delivered',
        messageId: 'first@mg.example.com',
        recipientEmail: first.member_email,
      }),
      mailgunEvent({
        type: 'delivered',
        messageId: 'unknown@mg.example.com',
        recipientEmail: 'nobody@example.com',
      }),
    ];

    const eventCount = await getAutomations().fetchLatestNonOpenedEvents();
    assert.equal(eventCount, 2, 'the unprocessable event is still counted as fetched');

    const updatedFirst = await readRecipient(first.id);
    assertDateEqual(
      updatedFirst.delivered_at,
      EVENT_DATE,
      'the matching recipient should be marked delivered',
    );

    const updatedSecond = await readRecipient(second.id);
    assert.equal(updatedSecond.delivered_at, null, 'an unrelated recipient should be untouched');
  });

  it('routes events from one batch send to each recipient by its own Message-Id', async function () {
    const revision = await createSendEmailRevision();
    const sent = [];
    for (let i = 0; i < 2; i++) {
      const member = await createMember();
      const step = await createRunStep({ revision, member });
      // As the poller records a batch send: one id per recipient, built from its step.
      const mailgunMessageId = buildRecipientMessageId({
        emailId: step.id,
        recipientEmail: member.email,
        domain: 'mg.example.com',
      });
      await persistEmailSent({
        automationActionRevisionId: revision.id,
        automationRunStepId: step.id,
        mailgunMessageId,
        memberEmail: member.email,
        memberId: member.id,
        memberName: member.name,
        memberUuid: member.uuid,
        trackClicks: true,
        trackOpens: true,
      });
      const recipient = await knex<Recipient>('automated_email_recipients')
        .where({ automation_run_step_id: step.id })
        .first();
      assert.ok(recipient, `expected a recipient for step ${step.id}`);
      sent.push({ recipient, mailgunMessageId });
    }
    const [first, second] = sent;
    assert.ok(first && second);

    mailgunEvents = [
      mailgunEvent({
        type: 'delivered',
        messageId: second.mailgunMessageId,
        recipientEmail: second.recipient.member_email,
      }),
      mailgunEvent({
        type: 'opened',
        messageId: first.mailgunMessageId,
        recipientEmail: first.recipient.member_email,
      }),
    ];

    await getAutomations().fetchLatestNonOpenedEvents();
    await getAutomations().fetchLatestOpenedEvents();

    const updatedFirst = await readRecipient(first.recipient.id);
    const updatedSecond = await readRecipient(second.recipient.id);
    assert.equal(updatedFirst.delivered_at, null);
    assertDateEqual(updatedFirst.opened_at, EVENT_DATE, 'the first recipient opened');
    assertDateEqual(updatedSecond.delivered_at, EVENT_DATE, 'the second recipient was delivered');
    assert.equal(updatedSecond.opened_at, null);
    assert.equal((await readRevision(revision.id)).email_opened_count, 1);
  });

  it('ignores events that are not tagged as automation emails', async function () {
    const revision = await createSendEmailRevision();
    const messageId = 'newsletter-message-id@mg.example.com';
    const recipient = await recordEmailSent({ revision, mailgunMessageId: messageId });

    mailgunEvents = [
      mailgunEvent({
        type: 'delivered',
        messageId,
        recipientEmail: recipient.member_email,
        tags: ['bulk-email'],
      }),
    ];

    const eventCount = await getAutomations().fetchLatestNonOpenedEvents();
    assert.equal(eventCount, 0);

    const updated = await readRecipient(recipient.id);
    assert.equal(updated.delivered_at, null);
  });
});
