import assert from 'node:assert/strict';
import sinon from 'sinon';
import type { SenderPolicy } from '../../../../../shared/mail';
import { validateEmailSenderFields } from '../../../../../core/server/api/endpoints/utils/validate-email-sender-fields';

type ValidationResult = ReturnType<SenderPolicy['validate']>;

function buildSenderPolicy(
  result: ValidationResult = {
    allowed: true,
    verificationEmailRequired: false,
  },
) {
  const validate = sinon.stub().returns(result);
  const senderPolicy: Pick<SenderPolicy, 'validate'> = {
    validate,
  };

  return {
    validate,
    senderPolicy,
  };
}

describe('validateEmailSenderFields', function () {
  it('does not validate when sender fields are missing', function () {
    const { validate, senderPolicy } = buildSenderPolicy();

    validateEmailSenderFields(senderPolicy, {});

    sinon.assert.notCalled(validate);
  });

  it('does not validate empty sender fields', function () {
    const { validate, senderPolicy } = buildSenderPolicy();

    validateEmailSenderFields(senderPolicy, {
      sender_email: '',
      sender_reply_to: '',
    });

    sinon.assert.notCalled(validate);
  });

  it('validates sender email and reply-to with correct address types', function () {
    const { validate, senderPolicy } = buildSenderPolicy();

    validateEmailSenderFields(senderPolicy, {
      sender_email: 'sender@example.com',
      sender_reply_to: 'reply@example.com',
    });

    sinon.assert.calledTwice(validate);
    sinon.assert.calledWithExactly(validate.firstCall, 'sender@example.com', 'from');
    sinon.assert.calledWithExactly(validate.secondCall, 'reply@example.com', 'replyTo');
  });

  it('throws when sender email is not allowed', function () {
    const { senderPolicy } = buildSenderPolicy({
      allowed: false,
      verificationEmailRequired: false,
    });

    assert.throws(
      () => {
        validateEmailSenderFields(senderPolicy, {
          sender_email: 'sender@example.com',
        });
      },
      {
        name: 'ValidationError',
        message: 'You cannot set sender_email to sender@example.com',
      },
    );
  });

  it('throws when sender reply-to requires verification', function () {
    const { senderPolicy } = buildSenderPolicy({
      allowed: true,
      verificationEmailRequired: true,
    });

    assert.throws(
      () => {
        validateEmailSenderFields(senderPolicy, {
          sender_reply_to: 'reply@example.com',
        });
      },
      {
        name: 'ValidationError',
        message: 'You cannot set sender_reply_to to reply@example.com without verification',
      },
    );
  });
});
