/**
 * Resend's webhook for newsletters sent through Resend: signed events posted to the members app
 * are recorded by the same event processor and storage as Mailgun's polled events.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

// Loaded with `require` rather than `import`, so the test shares the module instances Ghost
// boots with (see stripe-webhook-outcomes.test.ts).
const { agentProvider, fixtureManager, configUtils } = require('../../utils/e2e-framework');
const db = require('../../../core/server/data/db');
const DomainEvents = require('@tryghost/domain-events');
const emailAnalytics = require('../../../core/server/services/email-analytics');

const KEY = crypto.randomBytes(32);
const SECRET = `whsec_${KEY.toString('base64')}`;

type Recipient = { email_id: string; member_id: string; member_email: string };

function sign(body: string, id: string, key = KEY) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = crypto
    .createHmac('sha256', key)
    .update(`${id}.${timestamp}.${body}`)
    .digest('base64');
  return { 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,${signature}` };
}

function resendEvent(type: string, recipient: Recipient, data: Record<string, unknown> = {}) {
  return JSON.stringify({
    type,
    created_at: new Date().toISOString(),
    data: {
      email_id: `re_${crypto.randomUUID()}`,
      to: [recipient.member_email],
      tags: { 'ghost-email-id': recipient.email_id },
      ...data,
    },
  });
}

describe('Resend webhook', function () {
  let membersAgent: any;
  let recipients: Recipient[];

  function post(body: string, headers: Record<string, string>) {
    let request = membersAgent
      .post('/webhooks/resend/')
      .body(body)
      .header('content-type', 'application/json');
    for (const [name, value] of Object.entries(headers)) {
      request = request.header(name, value);
    }
    return request;
  }

  beforeAll(async function () {
    membersAgent = await agentProvider.getMembersAPIAgent();
    await fixtureManager.init('newsletters', 'members:newsletters', 'members:emails');
    recipients = await db
      .knex('email_recipients')
      .select('email_id', 'member_id', 'member_email')
      .whereNull('delivered_at')
      .whereNull('failed_at')
      .orderBy('id');
    assert.ok(recipients.length >= 3, 'The fixtures should have three undelivered recipients');
  });

  beforeEach(function () {
    configUtils.set('bulkEmail:provider', 'resend');
    configUtils.set('bulkEmail:resend', { apiKey: 're_test', webhookSecret: SECRET });
  });

  afterEach(async function () {
    await configUtils.restore();
  });

  afterAll(async function () {
    // Runs the stats aggregation the webhooks scheduled, so no timer outlives the suite
    await emailAnalytics.getNewsletters().service.aggregatePushedEvents();
  });

  it('is not found unless Resend sends newsletters', async function () {
    configUtils.set('bulkEmail:provider', 'mailgun');
    const body = resendEvent('email.delivered', recipients[0]);
    await post(body, sign(body, 'msg_not_found')).expectStatus(404);
  });

  it('refuses a request with a bad signature', async function () {
    const body = resendEvent('email.delivered', recipients[0]);
    await post(body, sign(body, 'msg_bad', crypto.randomBytes(32))).expectStatus(401);

    const recipient = await db
      .knex('email_recipients')
      .where({ email_id: recipients[0].email_id, member_id: recipients[0].member_id })
      .first();
    assert.equal(recipient.delivered_at, null);
  });

  it('records a delivered and an opened event on the email recipient', async function () {
    const [recipient] = recipients;
    for (const type of ['email.delivered', 'email.opened']) {
      const body = resendEvent(type, recipient);
      await post(body, sign(body, `msg_${type}`)).expectStatus(200);
    }
    await DomainEvents.allSettled();

    const row = await db
      .knex('email_recipients')
      .where({ email_id: recipient.email_id, member_id: recipient.member_id })
      .first();
    assert.ok(row.delivered_at, 'delivered_at should be set');
    assert.ok(row.opened_at, 'opened_at should be set');
  });

  it('records a permanent bounce as a failure with its SMTP codes', async function () {
    const recipient = recipients[1];
    const body = resendEvent('email.bounced', recipient, {
      bounce: {
        type: 'Permanent',
        subType: 'General',
        message: '550 5.1.1 The email account does not exist',
      },
    });
    await post(body, sign(body, 'msg_bounce')).expectStatus(200);
    await DomainEvents.allSettled();

    const failure = await db
      .knex('email_recipient_failures')
      .where({ email_id: recipient.email_id, member_id: recipient.member_id })
      .first();
    assert.equal(failure.code, 550);
    assert.equal(failure.enhanced_code, '5.1.1');
    assert.equal(failure.severity, 'permanent');

    const row = await db
      .knex('email_recipients')
      .where({ email_id: recipient.email_id, member_id: recipient.member_id })
      .first();
    assert.ok(row.failed_at, 'failed_at should be set');
  });

  it('records a spam complaint and suppresses the address', async function () {
    const recipient = recipients[2];
    const body = resendEvent('email.complained', recipient);
    await post(body, sign(body, 'msg_complaint')).expectStatus(200);
    await DomainEvents.allSettled();

    const complaint = await db
      .knex('email_spam_complaint_events')
      .where({ email_id: recipient.email_id, member_id: recipient.member_id })
      .first();
    assert.ok(complaint, 'a spam complaint event should be stored');

    const suppression = await db
      .knex('suppressions')
      .where({ email: recipient.member_email })
      .first();
    assert.equal(suppression?.reason, 'spam');
  });

  it('acknowledges and ignores events of mail Ghost did not send as a newsletter', async function () {
    const body = JSON.stringify({
      type: 'email.delivered',
      created_at: new Date().toISOString(),
      data: { email_id: 're_transactional', to: ['someone@example.com'], tags: {} },
    });
    await post(body, sign(body, 'msg_untagged')).expectStatus(200);
  });
});
