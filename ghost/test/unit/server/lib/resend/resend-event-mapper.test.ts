import assert from 'node:assert/strict';
import {
  mapResendEvent,
  type ResendWebhookEvent,
} from '../../../../../core/server/lib/resend/resend-event-mapper';

const EMAIL_ID = '6650a0c1e4b0a1a2b3c4d5e6';

function event(
  type: string,
  data: Partial<NonNullable<ResendWebhookEvent['data']>> = {},
): ResendWebhookEvent {
  return {
    type,
    created_at: '2026-01-01T12:00:05.000Z',
    data: {
      email_id: 're-1',
      to: ['member@example.com'],
      tags: { 'ghost-email-id': EMAIL_ID },
      ...data,
    },
  };
}

const base = {
  id: 'msg_1',
  recipientEmail: 'member@example.com',
  emailId: EMAIL_ID,
  providerId: undefined,
  provider: 'resend',
  timestamp: new Date('2026-01-01T12:00:05.000Z'),
  error: null,
};

describe('mapResendEvent', function () {
  it('maps delivered, opened and complained events', function () {
    assert.deepEqual(mapResendEvent(event('email.delivered'), 'msg_1'), {
      ...base,
      type: 'delivered',
    });
    assert.deepEqual(mapResendEvent(event('email.complained'), 'msg_1'), {
      ...base,
      type: 'complained',
    });
    assert.deepEqual(
      mapResendEvent(
        event('email.opened', { open: { timestamp: '2026-01-01T12:30:00.000Z' } }),
        'msg_1',
      ),
      { ...base, type: 'opened', timestamp: new Date('2026-01-01T12:30:00.000Z') },
    );
  });

  it('reads the email id from tags given as an array', function () {
    const mapped = mapResendEvent(
      event('email.delivered', { tags: [{ name: 'ghost-email-id', value: EMAIL_ID }] }),
      'msg_1',
    );
    assert.equal(mapped?.emailId, EMAIL_ID);
  });

  it('maps a permanent bounce to a permanent failure with the SMTP codes', function () {
    const mapped = mapResendEvent(
      event('email.bounced', {
        bounce: {
          type: 'Permanent',
          subType: 'General',
          diagnosticCode: ['smtp; 550 5.1.1 The email account does not exist'],
          message: 'The recipient does not exist.',
        },
      }),
      'msg_1',
    );
    assert.equal(mapped?.type, 'failed');
    assert.equal(mapped?.severity, 'permanent');
    assert.deepEqual(mapped?.error, {
      code: 550,
      enhancedCode: '5.1.1',
      message:
        'Permanent (General): smtp; 550 5.1.1 The email account does not exist: The recipient does not exist.',
    });
  });

  it('maps a bounce without SMTP details to a permanent failure with code 550', function () {
    const mapped = mapResendEvent(
      event('email.bounced', {
        bounce: { type: 'Permanent', subType: 'Suppressed', message: 'On the suppression list' },
      }),
      'msg_1',
    );
    assert.equal(mapped?.severity, 'permanent');
    assert.equal(mapped?.error?.code, 550);
    assert.equal(mapped?.error?.enhancedCode, null);
  });

  it('maps transient and undetermined bounces to temporary failures', function () {
    for (const type of ['Transient', 'Temporary', 'Undetermined']) {
      const mapped = mapResendEvent(
        event('email.bounced', { bounce: { type, message: 'Mailbox full' } }),
        'msg_1',
      );
      assert.equal(mapped?.severity, 'temporary', type);
      assert.equal(mapped?.error?.code, 450, type);
    }
  });

  it('maps a suppressed send to a permanent failure', function () {
    const mapped = mapResendEvent(
      event('email.suppressed', {
        suppressed: { type: 'OnAccountSuppressionList', message: 'Suppressed by Resend' },
      }),
      'msg_1',
    );
    assert.equal(mapped?.severity, 'permanent');
    assert.equal(
      mapped?.error?.message,
      'Suppressed: OnAccountSuppressionList: Suppressed by Resend',
    );
  });

  it('maps delays and sending failures to temporary failures', function () {
    assert.equal(mapResendEvent(event('email.delivery_delayed'), 'msg_1')?.severity, 'temporary');
    const failed = mapResendEvent(
      event('email.failed', { failed: { reason: 'reached_daily_quota' } }),
      'msg_1',
    );
    assert.equal(failed?.severity, 'temporary');
    assert.deepEqual(failed?.error, {
      code: 0,
      message: 'Failed: reached_daily_quota',
      enhancedCode: null,
    });
  });

  it('ignores clicks, sends and unknown events', function () {
    for (const type of ['email.clicked', 'email.sent', 'email.scheduled', 'contact.created']) {
      assert.equal(mapResendEvent(event(type), 'msg_1'), null, type);
    }
  });

  it('ignores events without the Ghost email id tag or a recipient', function () {
    assert.equal(
      mapResendEvent(event('email.delivered', { tags: { category: 'x' } }), 'msg_1'),
      null,
    );
    assert.equal(mapResendEvent(event('email.delivered', { tags: undefined }), 'msg_1'), null);
    assert.equal(mapResendEvent(event('email.delivered', { to: [] }), 'msg_1'), null);
    assert.equal(mapResendEvent({ type: 'email.delivered' }, 'msg_1'), null);
  });

  it('ignores payloads that do not match the webhook schema', function () {
    for (const payload of [
      null,
      'email.delivered',
      { ...event('email.delivered'), type: 1 },
      event('email.delivered', { to: 'member@example.com' as unknown as string[] }),
      event('email.delivered', { tags: 5 as unknown as Record<string, string> }),
    ]) {
      assert.equal(mapResendEvent(payload, 'msg_1'), null);
    }
  });

  it('still maps a bounce whose details have an unexpected shape', function () {
    const mapped = mapResendEvent(
      event('email.bounced', {
        bounce: { type: 'Permanent', diagnosticCode: 'smtp; 550' as unknown as string[] },
      }),
      'msg_1',
    );
    assert.equal(mapped?.severity, 'permanent');
    assert.deepEqual(mapped?.error, { code: 550, enhancedCode: null, message: 'Permanent' });
  });

  it('falls back to the current time without a valid timestamp', function () {
    const before = Date.now();
    const mapped = mapResendEvent(
      { ...event('email.delivered'), created_at: 'not a date' },
      'msg_1',
    );
    assert.ok(mapped!.timestamp.getTime() >= before);
  });
});
