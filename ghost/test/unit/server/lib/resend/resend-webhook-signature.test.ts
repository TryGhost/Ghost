import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  TIMESTAMP_TOLERANCE_SECONDS,
  verifyResendSignature,
} from '../../../../../core/server/lib/resend/resend-webhook-signature';

const KEY = Buffer.from('a-test-signing-key-of-32-bytes!!');
const SECRET = `whsec_${KEY.toString('base64')}`;
const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);
const BODY = '{"type":"email.delivered","data":{}}';

function sign(id: string, timestamp: number, body: string, key = KEY) {
  return crypto.createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
}

function headers(overrides: Record<string, string> = {}) {
  const timestamp = Math.floor(NOW / 1000);
  return {
    'svix-id': 'msg_1',
    'svix-timestamp': String(timestamp),
    'svix-signature': `v1,${sign('msg_1', timestamp, BODY)}`,
    ...overrides,
  };
}

describe('verifyResendSignature', function () {
  it('accepts a correctly signed body, as a string or a buffer', function () {
    assert.equal(
      verifyResendSignature({ secret: SECRET, rawBody: BODY, headers: headers(), now: NOW }),
      true,
    );
    assert.equal(
      verifyResendSignature({
        secret: SECRET,
        rawBody: Buffer.from(BODY),
        headers: headers(),
        now: NOW,
      }),
      true,
    );
  });

  it('accepts any one valid signature among several (secret rotation)', function () {
    const timestamp = Math.floor(NOW / 1000);
    const other = sign('msg_1', timestamp, BODY, Buffer.from('another-key-another-key-another!!'));
    const signature = `v1,${other} v1,${sign('msg_1', timestamp, BODY)}`;
    assert.equal(
      verifyResendSignature({
        secret: SECRET,
        rawBody: BODY,
        headers: headers({ 'svix-signature': signature }),
        now: NOW,
      }),
      true,
    );
  });

  it('refuses a changed body, a wrong secret or another message id', function () {
    assert.equal(
      verifyResendSignature({ secret: SECRET, rawBody: `${BODY} `, headers: headers(), now: NOW }),
      false,
    );
    assert.equal(
      verifyResendSignature({
        secret: `whsec_${Buffer.from('wrong-key-wrong-key-wrong-key-!!').toString('base64')}`,
        rawBody: BODY,
        headers: headers(),
        now: NOW,
      }),
      false,
    );
    assert.equal(
      verifyResendSignature({
        secret: SECRET,
        rawBody: BODY,
        headers: headers({ 'svix-id': 'msg_2' }),
        now: NOW,
      }),
      false,
    );
  });

  it('refuses a timestamp outside the tolerance', function () {
    const late = NOW + (TIMESTAMP_TOLERANCE_SECONDS + 1) * 1000;
    assert.equal(
      verifyResendSignature({ secret: SECRET, rawBody: BODY, headers: headers(), now: late }),
      false,
    );
  });

  it('refuses missing headers, other versions, malformed signatures and an empty secret', function () {
    const { 'svix-signature': _signature, ...unsigned } = headers();
    assert.equal(
      verifyResendSignature({ secret: SECRET, rawBody: BODY, headers: unsigned, now: NOW }),
      false,
    );
    const v2 = headers()['svix-signature'].replace('v1,', 'v2,');
    assert.equal(
      verifyResendSignature({
        secret: SECRET,
        rawBody: BODY,
        headers: headers({ 'svix-signature': v2 }),
        now: NOW,
      }),
      false,
    );
    assert.equal(
      verifyResendSignature({
        secret: SECRET,
        rawBody: BODY,
        headers: headers({ 'svix-signature': 'v1,abc' }),
        now: NOW,
      }),
      false,
    );
    assert.equal(
      verifyResendSignature({ secret: '', rawBody: BODY, headers: headers(), now: NOW }),
      false,
    );
  });
});
