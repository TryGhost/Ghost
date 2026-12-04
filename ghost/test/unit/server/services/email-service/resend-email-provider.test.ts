import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import sinon from 'sinon';
import logging from '@tryghost/logging';
import { ResendEmailProvider } from '../../../../../core/server/services/email-service/resend-email-provider';
const SendingService = require('../../../../../core/server/services/email-service/sending-service');

function createConfig(values: Record<string, unknown> = {}) {
  const bulkEmail: Record<string, unknown> = { resend: { apiKey: 're_test' }, ...values };
  return {
    get: sinon.stub().callsFake((key: string) => {
      if (key === 'bulkEmail') {
        return bulkEmail;
      }
      if (key === 'bulkEmail:resend') {
        return bulkEmail.resend;
      }
      return undefined;
    }),
  };
}

function okResponse(count: number) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ data: Array.from({ length: count }, (_, i) => ({ id: `re-${i}` })) }),
  };
}

const replacementDefinitions = [
  { id: 'name', token: /%%\{name\}%%/g, getValue: () => '' },
  { id: 'uuid', token: /%%\{uuid\}%%/g, trusted: true, getValue: () => '' },
  { id: 'list_unsubscribe', token: /%%\{list_unsubscribe\}%%/g, trusted: true, getValue: () => '' },
];

function recipient(email: string, name: string, uuid: string) {
  return {
    email,
    replacements: [
      { id: 'name', token: /%%\{name\}%%/g, value: name },
      { id: 'uuid', token: /%%\{uuid\}%%/g, value: uuid },
      {
        id: 'list_unsubscribe',
        token: /%%\{list_unsubscribe\}%%/g,
        value: `https://example.com/unsubscribe/?uuid=${uuid}&key=k`,
      },
    ],
  };
}

function emailData(overrides: Record<string, unknown> = {}) {
  return {
    subject: 'Weekly',
    html: '<p>Hi %%{name}%%</p><a href="https://example.com/u/%%{uuid}%%">%%{uuid}%%</a>',
    plaintext: 'Hi %%{name}% %%{name}%% %%{uuid}%%',
    from: '"Example" <news@example.com>',
    replyTo: 'reply@example.com',
    emailId: '6650a0c1e4b0a1a2b3c4d5e6',
    recipients: [
      recipient('a@example.com', 'Ann <b>', 'uuid-a'),
      recipient('b@example.com', 'Bob $& $1', 'uuid-b'),
    ],
    replacementDefinitions,
    ...overrides,
  };
}

describe('Resend Email Provider', function () {
  let fetchStub: sinon.SinonStub;

  beforeEach(function () {
    sinon.stub(logging, 'info');
    fetchStub = sinon
      .stub()
      .callsFake(async (url, init) => okResponse(JSON.parse(init.body).length));
  });

  afterEach(function () {
    sinon.restore();
  });

  describe('send', function () {
    it('sends one batch request with a message per recipient', async function () {
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });

      const response = await provider.send(emailData(), {
        openTrackingEnabled: true,
        clickTrackingEnabled: true,
        batchId: 'batch-1',
      });

      assert.deepEqual(response, { id: null });
      sinon.assert.calledOnce(fetchStub);
      const [url, init] = fetchStub.firstCall.args;
      assert.equal(url, 'https://api.resend.com/emails/batch');
      assert.equal(init.method, 'POST');
      assert.equal(init.headers.Authorization, 'Bearer re_test');
      assert.equal(
        init.headers['Idempotency-Key'],
        'ghost-email/6650a0c1e4b0a1a2b3c4d5e6/batch/batch-1',
      );

      const messages = JSON.parse(init.body);
      assert.equal(messages.length, 2);
      assert.deepEqual(messages[0].to, ['a@example.com']);
      assert.equal(messages[0].from, '"Example" <news@example.com>');
      assert.equal(messages[0].reply_to, 'reply@example.com');
      assert.equal(messages[0].subject, 'Weekly');
      assert.deepEqual(messages[0].tags, [
        { name: 'ghost-email-id', value: '6650a0c1e4b0a1a2b3c4d5e6' },
      ]);
    });

    it('applies the replacements, HTML-escaping member values only in the html body', async function () {
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });
      await provider.send(emailData(), {});

      const [a, b] = JSON.parse(fetchStub.firstCall.args[1].body);
      assert.equal(
        a.html,
        '<p>Hi Ann &lt;b&gt;</p><a href="https://example.com/u/uuid-a">uuid-a</a>',
      );
      assert.equal(a.text, 'Hi %%{name}% Ann <b> uuid-a');
      // Replacement patterns in values are inserted literally
      assert.equal(b.text, 'Hi %%{name}% Bob $& $1 uuid-b');
    });

    it('sets the List-Unsubscribe, Message-ID and auto-reply headers per recipient', async function () {
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });
      await provider.send(emailData(), {});

      const [a, b] = JSON.parse(fetchStub.firstCall.args[1].body);
      assert.equal(
        a.headers['List-Unsubscribe'],
        '<https://example.com/unsubscribe/?uuid=uuid-a&key=k>',
      );
      assert.equal(a.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
      assert.equal(a.headers['Auto-Submitted'], 'auto-generated');
      assert.equal(a.headers['X-Auto-Response-Suppress'], 'OOF, AutoReply');
      assert.equal(a.headers['X-Ghost-Email-Id'], '6650a0c1e4b0a1a2b3c4d5e6');
      assert.match(
        a.headers['Message-ID'],
        /^<6650a0c1e4b0a1a2b3c4d5e6\.[0-9a-f]{32}@example\.com>$/,
      );
      assert.notEqual(a.headers['Message-ID'], b.headers['Message-ID']);
    });

    it('derives a stable idempotency key from the recipients without a batch id', async function () {
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });
      await provider.send(emailData(), {});
      await provider.send(emailData({ recipients: [...emailData().recipients].reverse() }), {});

      const first = fetchStub.firstCall.args[1].headers['Idempotency-Key'];
      assert.match(first, /^ghost-email\/6650a0c1e4b0a1a2b3c4d5e6\/recipients\/[0-9a-f]{64}$/);
      assert.equal(fetchStub.secondCall.args[1].headers['Idempotency-Key'], first);
    });

    it('sends the same payload when a batch is rebuilt for a retry', async function () {
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });
      fetchStub.onFirstCall().rejects(new Error('socket hang up'));
      // What SendingService does without recipient accounting: new random values per attempt
      const sendingService = new SendingService({
        emailProvider: provider,
        emailRenderer: {
          renderBody: async () => ({
            html: '<img src="https://ads.example.com/%%{uniqueid}%%">',
            plaintext: '%%{uniqueid_2}%%',
            replacements: ['uniqueid', 'uniqueid_2'].map((id) => ({
              id,
              token: new RegExp(`%%\\{${id}\\}%%`, 'g'),
              trusted: true,
              getValue: () => crypto.randomUUID(),
            })),
          }),
          getSubject: () => 'Weekly',
          getFromAddress: () => 'news@example.com',
          getReplyToAddress: () => null,
        },
        emailAddressService: {},
      });
      const data = {
        post: {},
        newsletter: {},
        segment: null,
        emailId: '6650a0c1e4b0a1a2b3c4d5e6',
        members: [{ email: 'a@example.com' }, { email: 'b@example.com' }],
      };

      await assert.rejects(sendingService.send(data, {}), /socket hang up/);
      await sendingService.send(data, {});

      const [first, second] = fetchStub.getCalls().map((call) => call.args[1]);
      assert.equal(second.headers['Idempotency-Key'], first.headers['Idempotency-Key']);
      assert.equal(second.body, first.body);
      const [a, b] = JSON.parse(first.body);
      assert.match(a.text, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
      assert.notEqual(a.text, b.text);
    });

    it('gives each batch its own unique ids and leaves test emails alone', function () {
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });
      const token = /%%\{uniqueid\}%%/g;
      const data = emailData({
        plaintext: '%%{uniqueid}%%',
        recipients: [
          { email: 'a@example.com', replacements: [{ id: 'uniqueid', token, value: 'random' }] },
        ],
        replacementDefinitions: [{ id: 'uniqueid', token, trusted: true }],
      });
      const text = (emailId: string | null, batchId: string) =>
        provider.buildMessages({ ...data, emailId }, { batchId })[0].text;

      assert.notEqual(text(data.emailId, 'batch-1'), text(data.emailId, 'batch-2'));
      assert.equal(text(null, 'batch-1'), 'random');
    });

    it('sends test emails without an email id tag or idempotency key', async function () {
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });
      await provider.send(emailData({ emailId: null }), {});

      const init = fetchStub.firstCall.args[1];
      assert.equal(init.headers['Idempotency-Key'], undefined);
      const [a] = JSON.parse(init.body);
      assert.equal(a.tags, undefined);
      assert.equal(a.headers['X-Ghost-Email-Id'], undefined);
    });

    it('adds the configured tag and schedules future delivery times', async function () {
      const provider = new ResendEmailProvider({
        config: createConfig({ resend: { apiKey: 're_test', tag: 'blog' } }),
        fetch: fetchStub,
      });
      const deliveryTime = new Date(Date.now() + 60 * 1000);
      await provider.send(emailData(), { deliveryTime });

      const [a] = JSON.parse(fetchStub.firstCall.args[1].body);
      assert.deepEqual(a.tags[1], { name: 'ghost-tag', value: 'blog' });
      assert.equal(a.scheduled_at, deliveryTime.toISOString());
    });

    it('sends the same scheduled body when a retry comes after the delivery time', async function () {
      const clock = sinon.useFakeTimers({
        now: new Date('2026-12-04T12:00:00Z'),
        toFake: ['Date'],
      });
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });
      fetchStub.onFirstCall().rejects(new Error('socket hang up'));
      const deliveryTime = new Date('2026-12-04T12:01:00Z');
      const options = { deliveryTime, batchId: 'batch-1' };

      await assert.rejects(provider.send(emailData(), options), /socket hang up/);
      clock.tick(5 * 60 * 1000);
      await provider.send(emailData(), options);

      const [first, second] = fetchStub.getCalls().map((call) => call.args[1]);
      assert.equal(second.headers['Idempotency-Key'], first.headers['Idempotency-Key']);
      assert.equal(second.body, first.body);
      assert.equal(JSON.parse(second.body)[0].scheduled_at, '2026-12-04T12:01:00.000Z');
    });

    it('sends at once when Resend refuses the scheduled body with 422', async function () {
      fetchStub.onFirstCall().resolves({
        ok: false,
        status: 422,
        json: async () => ({
          statusCode: 422,
          name: 'validation_error',
          message: 'The `scheduled_at` field must be a future date',
        }),
      });
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });
      const deliveryTime = new Date(Date.now() - 60 * 1000);

      await provider.send(emailData(), { deliveryTime, batchId: 'batch-1' });

      const [first, second] = fetchStub.getCalls().map((call) => call.args[1]);
      assert.equal(fetchStub.callCount, 2);
      assert.equal(second.headers['Idempotency-Key'], first.headers['Idempotency-Key']);
      const scheduled = JSON.parse(first.body);
      assert.equal(scheduled[0].scheduled_at, deliveryTime.toISOString());
      assert.deepEqual(
        JSON.parse(second.body),
        scheduled.map(({ scheduled_at: _scheduledAt, ...rest }: any) => rest),
      );
    });

    describe('a later sending run after a lost response', function () {
      let accepted: { key: string; body: string }[];
      let loseNextResponse: boolean;

      // Resend as documented: a key holds the first accepted body for 24 hours, the same
      // body replays its answer, another body is refused with 409, a refusal keeps no key
      beforeEach(function () {
        accepted = [];
        loseNextResponse = false;
        fetchStub.callsFake(async (url, init) => {
          const key = init.headers['Idempotency-Key'];
          const messages = JSON.parse(init.body);
          const held = accepted.find((entry) => entry.key === key);
          if (held && held.body !== init.body) {
            return {
              ok: false,
              status: 409,
              json: async () => ({
                statusCode: 409,
                name: 'invalid_idempotent_request',
                message: 'the request body was modified',
              }),
            };
          }
          if (
            !held &&
            messages.some((m: any) => m.scheduled_at && Date.parse(m.scheduled_at) < Date.now())
          ) {
            return {
              ok: false,
              status: 422,
              json: async () => ({
                statusCode: 422,
                name: 'validation_error',
                message: 'The `scheduled_at` field must be a future date',
              }),
            };
          }
          if (!held) {
            accepted.push({ key, body: init.body });
          }
          if (loseNextResponse) {
            loseNextResponse = false;
            throw new Error('socket hang up');
          }
          return okResponse(messages.length);
        });
      });

      it('counts the batch as sent when the new run has another delivery time', async function () {
        const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });
        const firstRun = { deliveryTime: new Date(Date.now() + 60 * 1000), batchId: 'batch-1' };
        // `BatchSendingService` spreads the batches again from the new run's start
        const laterRun = { deliveryTime: new Date(Date.now() + 5 * 60 * 1000), batchId: 'batch-1' };

        loseNextResponse = true;
        await assert.rejects(provider.send(emailData(), firstRun), /socket hang up/);
        assert.deepEqual(await provider.send(emailData(), laterRun), { id: null });

        const calls = fetchStub.getCalls().map((call) => call.args[1]);
        assert.equal(calls.length, 2);
        assert.equal(calls[1].headers['Idempotency-Key'], calls[0].headers['Idempotency-Key']);
        assert.notEqual(calls[1].body, calls[0].body);
        assert.equal(accepted.length, 1);
      });

      it('counts the batch as sent when the new run sends it at once', async function () {
        const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });

        loseNextResponse = true;
        await assert.rejects(
          provider.send(emailData(), {
            deliveryTime: new Date(Date.now() + 60 * 1000),
            batchId: 'batch-1',
          }),
          /socket hang up/,
        );
        // A delivery time that passed before the batch went out (Resend checks the key
        // before the date), and a run that sends at once without `scheduled_at`
        await provider.send(emailData(), {
          deliveryTime: new Date(Date.now() - 1000),
          batchId: 'batch-1',
        });
        await provider.send(emailData(), { batchId: 'batch-1' });

        const keys = fetchStub.getCalls().map((call) => call.args[1].headers['Idempotency-Key']);
        assert.equal(keys.length, 3);
        assert.equal(new Set(keys).size, 1);
        assert.equal(accepted.length, 1);
      });

      it('still fails a batch Resend never accepted', async function () {
        const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });
        fetchStub.onFirstCall().rejects(new Error('socket hang up'));

        await assert.rejects(provider.send(emailData(), { batchId: 'batch-1' }), /socket hang up/);
        await provider.send(emailData(), { batchId: 'batch-1' });

        assert.equal(fetchStub.callCount, 2);
        assert.equal(accepted.length, 1);
      });
    });

    it('does not resend or accept other refusals', async function () {
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });
      const refuse = (status: number, name: string, message: string) =>
        fetchStub.resolves({
          ok: false,
          status,
          json: async () => ({ statusCode: status, name, message }),
        });

      refuse(409, 'concurrent_idempotent_requests', 'another request is in progress');
      await assert.rejects(provider.send(emailData(), { batchId: 'batch-1' }), /Resend Error 409/);
      assert.equal(fetchStub.callCount, 1);

      // A test email has no idempotency key, so a 409 cannot be about one of ours
      refuse(409, 'invalid_idempotent_request', 'the request body was modified');
      await assert.rejects(provider.send(emailData({ emailId: null }), {}), /Resend Error 409/);
      assert.equal(fetchStub.callCount, 2);

      refuse(422, 'validation_error', 'Invalid `to`');
      const deliveryTime = new Date(Date.now() + 60 * 1000);
      await assert.rejects(provider.send(emailData(), { deliveryTime }), /Resend Error 422/);
      assert.equal(fetchStub.callCount, 3);
    });

    it('uses a configured base url', async function () {
      const provider = new ResendEmailProvider({
        config: createConfig({ resend: { apiKey: 're_test', baseUrl: 'http://localhost:9999/' } }),
        fetch: fetchStub,
      });
      await provider.send(emailData(), {});
      assert.equal(fetchStub.firstCall.args[0], 'http://localhost:9999/emails/batch');
    });

    it('throws an EmailError with the Resend status and message', async function () {
      fetchStub.resolves({
        ok: false,
        status: 422,
        json: async () => ({ statusCode: 422, name: 'validation_error', message: 'Invalid `to`' }),
      });
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });

      await assert.rejects(provider.send(emailData(), {}), (err: any) => {
        assert.equal(err.name, 'EmailError');
        assert.equal(err.statusCode, 422);
        assert.equal(err.code, 'BULK_EMAIL_SEND_FAILED');
        assert.equal(err.message, 'Resend Error 422: Invalid `to`');
        assert.equal(err.context, 'Resend Error 422: validation_error');
        return true;
      });
    });

    it('throws when Resend accepts fewer messages than were sent', async function () {
      fetchStub.resolves(okResponse(1));
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });

      await assert.rejects(provider.send(emailData(), {}), /Resend accepted 1 of 2 messages/);
    });

    it('wraps network errors', async function () {
      fetchStub.rejects(new Error('socket hang up'));
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });

      await assert.rejects(provider.send(emailData(), {}), (err: any) => {
        assert.equal(err.name, 'EmailError');
        assert.equal(err.message, 'Resend Error: socket hang up');
        return true;
      });
    });

    it('fails without an API key and without calling Resend', async function () {
      const provider = new ResendEmailProvider({
        config: createConfig({ resend: {} }),
        fetch: fetchStub,
      });

      await assert.rejects(provider.send(emailData(), {}), /Resend is not configured/);
      sinon.assert.notCalled(fetchStub);
    });

    it('fails with an invalid Resend config and without calling Resend', async function () {
      const provider = new ResendEmailProvider({
        config: createConfig({ resend: { apiKey: 're_test', baseUrl: 'not a url' } }),
        fetch: fetchStub,
      });

      await assert.rejects(provider.send(emailData(), {}), (err: any) => {
        assert.equal(err.message, 'Resend is not configured');
        assert.match(err.context, /bulkEmail\.resend is invalid: .*baseUrl/s);
        return true;
      });
      assert.equal(provider.isConfigured(), false);
      sinon.assert.notCalled(fetchStub);
    });

    it('treats a success body without accepted messages as a failure', async function () {
      fetchStub.resolves({ ok: true, status: 200, json: async () => ({ data: 'unexpected' }) });
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });

      await assert.rejects(provider.send(emailData(), {}), /Resend accepted 0 of 2 messages/);
    });

    it('refuses more than 100 recipients', async function () {
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });
      const recipients = Array.from({ length: 101 }, (_, i) =>
        recipient(`r${i}@example.com`, 'R', `u${i}`),
      );

      await assert.rejects(provider.send(emailData({ recipients }), {}), /100 recipients/);
      sinon.assert.notCalled(fetchStub);
    });

    it('checks the accounted recipient count before calling Resend', async function () {
      const provider = new ResendEmailProvider({ config: createConfig(), fetch: fetchStub });

      await assert.rejects(
        provider.send(emailData(), { expectedRecipientCount: 3, batchId: 'batch-1' }),
        (err: any) => err.code === 'BULK_EMAIL_RECIPIENT_VERIFICATION_FAILED',
      );
      sinon.assert.notCalled(fetchStub);
    });
  });

  describe('limits', function () {
    it('caps the maximum recipients at 100 and honours a smaller batch size', function () {
      assert.equal(new ResendEmailProvider({ config: createConfig() }).getMaximumRecipients(), 100);
      assert.equal(
        new ResendEmailProvider({
          config: createConfig({ batchSize: 1000 }),
        }).getMaximumRecipients(),
        100,
      );
      assert.equal(
        new ResendEmailProvider({ config: createConfig({ batchSize: 50 }) }).getMaximumRecipients(),
        50,
      );
    });

    it('returns the configured target delivery window', function () {
      assert.equal(
        new ResendEmailProvider({ config: createConfig() }).getTargetDeliveryWindow(),
        0,
      );
      assert.equal(
        new ResendEmailProvider({
          config: createConfig({ targetDeliveryWindow: '300000' }),
        }).getTargetDeliveryWindow(),
        300000,
      );
    });
  });
});
