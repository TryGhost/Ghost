import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import sinon from 'sinon';
import type { Request, Response } from 'express';
import { ResendWebhookController } from '../../../../../core/server/services/email-analytics/resend-webhook-controller';

const KEY = Buffer.from('a-test-signing-key-of-32-bytes!!');
const SECRET = `whsec_${KEY.toString('base64')}`;
const EMAIL_ID = '6650a0c1e4b0a1a2b3c4d5e6';

function createConfig({
  provider = 'resend',
  webhookSecret = SECRET,
}: { provider?: string; webhookSecret?: string } = {}) {
  return {
    get: (key: string) =>
      (
        {
          'bulkEmail:provider': provider,
          'bulkEmail:resend:webhookSecret': webhookSecret,
        } as Record<string, unknown>
      )[key],
  };
}

function signedRequest(payload: unknown, { id = 'msg_1', secretKey = KEY } = {}) {
  const body = Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload));
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto
    .createHmac('sha256', secretKey)
    .update(`${id}.${timestamp}.`)
    .update(body)
    .digest('base64');
  return {
    body,
    headers: {
      'svix-id': id,
      'svix-timestamp': String(timestamp),
      'svix-signature': `v1,${signature}`,
    },
  };
}

function createRes() {
  return { sendStatus: sinon.stub() };
}

const delivered = {
  type: 'email.delivered',
  created_at: '2026-01-01T12:00:05.000Z',
  data: { email_id: 're-1', to: ['member@example.com'], tags: { 'ghost-email-id': EMAIL_ID } },
};

describe('ResendWebhookController', function () {
  let processEvents: sinon.SinonStub;
  let logging: { warn: sinon.SinonStub; error: sinon.SinonStub };

  beforeEach(function () {
    processEvents = sinon.stub().resolves();
    logging = { warn: sinon.stub(), error: sinon.stub() };
  });

  function controller(config = createConfig()) {
    const instance = new ResendWebhookController({ config, processEvents, logging });
    // Tests pass partial requests and responses
    return {
      handle: (req: unknown, res: unknown) => instance.handle(req as Request, res as Response),
    };
  }

  it('processes a signed newsletter event and responds 200', async function () {
    const res = createRes();
    await controller().handle(signedRequest(delivered), res);

    sinon.assert.calledOnceWithExactly(res.sendStatus, 200);
    sinon.assert.calledOnce(processEvents);
    const [[event]] = processEvents.firstCall.args;
    assert.deepEqual(event, {
      id: 'msg_1',
      type: 'delivered',
      recipientEmail: 'member@example.com',
      emailId: EMAIL_ID,
      providerId: undefined,
      provider: 'resend',
      timestamp: new Date('2026-01-01T12:00:05.000Z'),
      error: null,
    });
  });

  it('responds 404 when Resend does not send newsletters or has no signing secret', async function () {
    for (const config of [
      createConfig({ provider: 'mailgun' }),
      createConfig({ webhookSecret: '' }),
    ]) {
      const res = createRes();
      await controller(config).handle(signedRequest(delivered), res);
      sinon.assert.calledOnceWithExactly(res.sendStatus, 404);
    }
    sinon.assert.notCalled(processEvents);
  });

  it('responds 401 to a bad signature without processing', async function () {
    const res = createRes();
    await controller().handle(
      signedRequest(delivered, { secretKey: Buffer.from('wrong-key-wrong-key-wrong-key-!!') }),
      res,
    );

    sinon.assert.calledOnceWithExactly(res.sendStatus, 401);
    sinon.assert.calledOnce(logging.warn);
    sinon.assert.notCalled(processEvents);
  });

  it('responds 401 when the body was parsed instead of kept raw', async function () {
    const res = createRes();
    const req = signedRequest(delivered);
    await controller().handle({ ...req, body: delivered }, res);

    sinon.assert.calledOnceWithExactly(res.sendStatus, 401);
  });

  it('responds 400 to a signed body that is not JSON', async function () {
    const res = createRes();
    await controller().handle(signedRequest('not json'), res);

    sinon.assert.calledOnceWithExactly(res.sendStatus, 400);
    sinon.assert.notCalled(processEvents);
  });

  it('acknowledges events Ghost does not record', async function () {
    const res = createRes();
    await controller().handle(signedRequest({ ...delivered, type: 'email.clicked' }), res);
    await controller().handle(
      signedRequest({ ...delivered, data: { ...delivered.data, tags: {} } }),
      res,
    );

    sinon.assert.alwaysCalledWithExactly(res.sendStatus, 200);
    sinon.assert.notCalled(processEvents);
  });

  it('responds 500 when processing fails, so that Resend retries', async function () {
    processEvents.rejects(new Error('database is locked'));
    const res = createRes();
    await controller().handle(signedRequest(delivered), res);

    sinon.assert.calledOnceWithExactly(res.sendStatus, 500);
    sinon.assert.calledOnce(logging.error);
  });
});
