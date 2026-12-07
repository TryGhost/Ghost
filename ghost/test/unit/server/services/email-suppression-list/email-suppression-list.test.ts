import assert from 'node:assert/strict';
// @ts-expect-error This module lacks type definitions.
import emailSuppressionList from '../../../../../core/server/services/email-suppression-list/email-suppression-list';
import { EmailSuppressedEvent } from '../../../../../core/shared/events/email-suppressed-event';
const { EmailSuppressionData } = emailSuppressionList;

describe('EmailSuppressionData', function () {
  it('Has null info when not suppressed', function () {
    const now = new Date();
    const data = new EmailSuppressionData(false, {
      reason: 'spam',
      timestamp: now,
    });

    assert(data.suppressed === false);
    assert(data.info === null);
  });
  it('Has info when suppressed', function () {
    const now = new Date();
    const data = new EmailSuppressionData(true, {
      reason: 'spam',
      timestamp: now,
    });

    assert(data.suppressed === true);
    assert(data.info.reason === 'spam');
    assert(data.info.timestamp === now);
  });
});

describe('EmailSuppressedEvent', function () {
  it('defines the email.suppressed schema', function () {
    assert.equal(EmailSuppressedEvent.name, 'email.suppressed');

    const validSpam = EmailSuppressedEvent.schema.safeParse({
      emailAddress: 'test@test.com',
      emailId: '1234567890abcdef',
      reason: 'spam',
      timestamp: new Date(),
    });
    assert.equal(validSpam.success, true);

    const validBounceWithNullEmailId = EmailSuppressedEvent.schema.safeParse({
      emailAddress: 'test@test.com',
      emailId: null,
      reason: 'bounce',
      timestamp: new Date(),
    });
    assert.equal(validBounceWithNullEmailId.success, true);

    const invalidReason = EmailSuppressedEvent.schema.safeParse({
      emailAddress: 'test@test.com',
      emailId: '1234567890abcdef',
      reason: 'other',
      timestamp: new Date(),
    });
    assert.equal(invalidReason.success, false);

    const missingTimestamp = EmailSuppressedEvent.schema.safeParse({
      emailAddress: 'test@test.com',
      emailId: '1234567890abcdef',
      reason: 'spam',
    });
    assert.equal(missingTimestamp.success, false);
  });
});
