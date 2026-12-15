import assert from 'node:assert/strict';
import type { EmailProvider, EmailStream } from '../../../core/server/lib/email-providers/provider';
import type { MessageResult } from '../../../core/server/lib/email-providers/sending';
import {
  ADA,
  ALAN,
  FAILURES,
  GRACE,
  MARKUP_NAME,
  MARKUP_NAME_ESCAPED,
  REPLACEMENT_SYNTAX_NAME,
  REPLACEMENT_SYNTAX_NAME_ESCAPED,
  assertProviderError,
  batchEmail,
  deliveryTo,
  expectedHtml,
  expectedText,
  isIncorrectUsage,
  manyMembers,
  memberCalled,
  messageBatch,
  singleEmail,
  unsubscribeUrl,
  type Member,
} from './fixtures';
import type { ContractTestContext, ProviderHarness } from './index';

/** A send that personalizes one template per recipient: the newsletter and automation batches */
type TemplatedSend = {
  readonly method: 'sendBatch' | 'sendMessages';
  readonly stream: EmailStream;
  send(harness: ProviderHarness, recipients: Member[], trackOpens: boolean): Promise<unknown>;
  subject(member: Member): string;
  maximum(provider: EmailProvider): number;
};

const sendBatch: TemplatedSend = {
  method: 'sendBatch',
  stream: 'newsletters',
  send: (harness, recipients, trackOpens) =>
    harness.provider.sendBatch(batchEmail(recipients), {
      openTrackingEnabled: trackOpens,
      clickTrackingEnabled: false,
    }),
  // Newsletter subjects carry no tokens
  subject: () => 'Weekly {{ news }}',
  maximum: (provider) => provider.getMaximumRecipients(),
};

const sendMessages: TemplatedSend = {
  method: 'sendMessages',
  stream: 'automations',
  send: (harness, recipients, trackOpens) =>
    harness.provider.sendMessages(messageBatch(recipients, { trackOpens })),
  subject: (member) => `Welcome, ${member.name}`,
  maximum: (provider) => provider.getMaximumMessages(),
};

/**
 * Each send method, called with a valid request. An all-or-nothing send throws when its request
 * fails; `sendMessages` may report a failure per recipient instead, which its own tests cover.
 */
const anySend: ReadonlyArray<{
  readonly method: string;
  readonly allOrNothing: boolean;
  send(harness: ProviderHarness): Promise<unknown>;
}> = [
  {
    method: 'sendBatch',
    allOrNothing: true,
    send: (harness) =>
      harness.provider.sendBatch(batchEmail([ADA, GRACE]), {
        openTrackingEnabled: false,
        clickTrackingEnabled: false,
        batchId: 'batch-1',
      }),
  },
  {
    method: 'sendMessages',
    allOrNothing: false,
    send: (harness) => harness.provider.sendMessages(messageBatch([ADA])),
  },
  {
    method: 'sendSingle',
    allOrNothing: true,
    send: (harness) => harness.provider.sendSingle(singleEmail()),
  },
];

export function describeSendingTests({ describe, it, withHarness }: ContractTestContext): void {
  const templatedSendTests = (templated: TemplatedSend) => {
    it(
      'delivers one message per recipient with their own values and List-Unsubscribe URL',
      withHarness(async (harness) => {
        await templated.send(harness, [ADA, GRACE], false);

        assert.equal(harness.deliveries().length, 2);
        for (const member of [ADA, GRACE]) {
          const delivery = deliveryTo(harness, member.email);
          assert.equal(delivery.stream, templated.stream);
          assert.equal(delivery.subject, templated.subject(member));
          assert.equal(delivery.html, expectedHtml(member));
          assert.equal(delivery.text, expectedText(member));
          assert.equal(delivery.listUnsubscribe, unsubscribeUrl(member));
        }
        // Automation events find their recipient by message id; a newsletter batch may share one
        if (templated.method === 'sendMessages') {
          assert.equal(new Set(harness.deliveries().map(({ messageId }) => messageId)).size, 2);
        }
      }),
    );

    it(
      'escapes untrusted values exactly once in HTML, and never in the subject or text',
      withHarness(async (harness) => {
        const member = memberCalled(MARKUP_NAME, 4);
        await templated.send(harness, [member], false);

        const delivery = deliveryTo(harness, member.email);
        assert.equal(delivery.subject, templated.subject(member));
        assert.equal(delivery.html, expectedHtml(member, MARKUP_NAME_ESCAPED));
        assert.equal(delivery.text, expectedText(member));
      }),
    );

    it(
      'inserts values literally, without substituting them again',
      withHarness(async (harness) => {
        const member = memberCalled(REPLACEMENT_SYNTAX_NAME, 5);
        await templated.send(harness, [member], false);

        const delivery = deliveryTo(harness, member.email);
        assert.equal(delivery.subject, templated.subject(member));
        assert.equal(delivery.html, expectedHtml(member, REPLACEMENT_SYNTAX_NAME_ESCAPED));
        assert.equal(delivery.text, expectedText(member));
      }),
    );

    it(
      'tracks opens only when asked to',
      withHarness(async (harness) => {
        await templated.send(harness, [ADA], true);
        await templated.send(harness, [GRACE], false);

        assert.equal(deliveryTo(harness, ADA.email).trackOpens, true);
        assert.equal(deliveryTo(harness, GRACE.email).trackOpens, false);
      }),
    );

    it(
      'refuses more recipients than its maximum',
      withHarness(async (harness) => {
        const recipients = manyMembers(templated.maximum(harness.provider) + 1);

        await assert.rejects(templated.send(harness, recipients, false), isIncorrectUsage);
        assert.deepEqual(harness.deliveries(), []);
      }),
    );
  };

  describe('sendBatch', function () {
    templatedSendTests(sendBatch);

    it(
      'sends the batch’s sender, reply-to and email id',
      withHarness(async (harness) => {
        await harness.provider.sendBatch(batchEmail([ADA]), {
          openTrackingEnabled: false,
          clickTrackingEnabled: false,
        });

        const delivery = deliveryTo(harness, ADA.email);
        assert.equal(delivery.from, 'Site <news@site.example.com>');
        assert.equal(delivery.replyTo, 'editor@site.example.com');
        assert.equal(delivery.emailId, 'email-1');
      }),
    );

    it(
      'without a list_unsubscribe replacement, sends no List-Unsubscribe or refuses the batch',
      withHarness(async (harness) => {
        const send = harness.provider.sendBatch(batchEmail([ADA], { withListUnsubscribe: false }), {
          openTrackingEnabled: false,
          clickTrackingEnabled: false,
        });

        // A provider that must give every message an unsubscribe header refuses before sending
        const refused = await send.then(
          () => false,
          (err: unknown) => {
            assert.ok(isIncorrectUsage(err), `expected IncorrectUsageError, got ${String(err)}`);
            return true;
          },
        );
        if (refused) {
          assert.deepEqual(harness.deliveries(), []);
        } else {
          assert.equal(deliveryTo(harness, ADA.email).listUnsubscribe, null);
        }
      }),
    );

    it(
      'delivers a test email, which has no email id',
      withHarness(async (harness) => {
        await harness.provider.sendBatch(batchEmail([ADA], { emailId: null }), {
          openTrackingEnabled: false,
          clickTrackingEnabled: false,
        });

        assert.equal(deliveryTo(harness, ADA.email).emailId, null);
      }),
    );

    it(
      'honours a delivery time only when it can schedule delivery',
      withHarness(async (harness) => {
        // Whole seconds: providers may schedule no more precisely, as Mailgun's RFC 2822 dates
        const deliveryTime = new Date(Math.floor(Date.now() / 1000) * 1000 + 60 * 60 * 1000);
        const send = harness.provider.sendBatch(batchEmail([ADA]), {
          openTrackingEnabled: false,
          clickTrackingEnabled: false,
          deliveryTime,
        });

        if (harness.provider.capabilities.scheduledDelivery) {
          await send;
          assert.deepEqual(deliveryTo(harness, ADA.email).deliveryTime, deliveryTime);
        } else {
          await assert.rejects(send, isIncorrectUsage);
          assert.deepEqual(harness.deliveries(), []);
        }
      }),
    );

    it(
      'sends nothing when the recipient count does not match the expected count',
      withHarness(async (harness) => {
        await assert.rejects(
          harness.provider.sendBatch(batchEmail([ADA, GRACE]), {
            openTrackingEnabled: false,
            clickTrackingEnabled: false,
            expectedRecipientCount: 3,
            batchId: 'batch-1',
          }),
          { code: 'BULK_EMAIL_RECIPIENT_VERIFICATION_FAILED' },
        );
        assert.deepEqual(harness.deliveries(), []);
      }),
    );

    it(
      'never puts recipient data on its error',
      withHarness(async (harness) => {
        harness.failSendRequest('permanent', { after: 0 });

        await assert.rejects(
          harness.provider.sendBatch(batchEmail([ADA]), {
            openTrackingEnabled: false,
            clickTrackingEnabled: false,
          }),
          (err: unknown) => {
            const serialized = JSON.stringify(err, Object.getOwnPropertyNames(err));
            assert.ok(!serialized.includes(ADA.email));
            assert.ok(!serialized.includes(ADA.uuid));
            return true;
          },
        );
      }),
    );
  });

  describe('sendMessages', function () {
    templatedSendTests(sendMessages);

    it(
      'resolves to an accepted result per recipient key, with the message id it delivered',
      withHarness(async (harness) => {
        const batch = messageBatch([ADA, GRACE, ALAN]);
        const results = await harness.provider.sendMessages(batch);

        assert.deepEqual(
          [...results.keys()].toSorted(),
          batch.recipients.map(({ key }) => key).toSorted(),
        );
        for (const { key, email } of batch.recipients) {
          const result = results.get(key);
          assert.equal(result?.status, 'accepted');
          assert.ok(!/[<>]/.test(result.messageId));
          assert.equal(deliveryTo(harness, email).messageId, result.messageId);
        }
      }),
    );

    it(
      'gives a recipient key the same message id when it is sent to the same address again',
      withHarness(async (harness) => {
        const first = await harness.provider.sendMessages(messageBatch([ADA, GRACE]));
        const second = await harness.provider.sendMessages(messageBatch([ADA, GRACE]));

        assert.deepEqual(first, second);
      }),
    );

    it(
      'refuses a batch with an address twice, ignoring case, or a key twice',
      withHarness(async (harness) => {
        const sameAddress = [ADA, { ...ADA, email: ADA.email.toUpperCase(), key: 'other-step' }];
        const sameKey = [
          { ...ADA, key: 'step-1' },
          { ...GRACE, key: 'step-1' },
        ];

        for (const recipients of [sameAddress, sameKey]) {
          await assert.rejects(
            harness.provider.sendMessages(messageBatch(recipients)),
            isIncorrectUsage,
          );
        }
        assert.deepEqual(harness.deliveries(), []);
      }),
    );

    for (const failure of FAILURES) {
      for (const after of [0, 1]) {
        it(
          `reports a ${failure} failure after ${after} successful requests without hiding recipients it reached`,
          withHarness(async (harness) => {
            harness.failSendRequest(failure, { after });
            const batch = messageBatch([ADA, GRACE, ALAN]);

            let results: ReadonlyMap<string, MessageResult>;
            try {
              results = await harness.provider.sendMessages(batch);
            } catch (err) {
              assertProviderError(failure)(err);
              assert.equal(
                after,
                0,
                'a provider that has already reached a recipient reports each failure per recipient',
              );
              // Throwing tells the caller that no recipient was reached
              if (failure !== 'outcome-unknown') {
                assert.deepEqual(harness.deliveries(), []);
              }
              return;
            }

            const delivered = new Set(harness.deliveries().map(({ to }) => to));
            assert.equal(results.size, batch.recipients.length);
            for (const { key, email } of batch.recipients) {
              const result = results.get(key);
              assert.ok(result, `no result for ${key}`);
              if (result.status === 'accepted') {
                assert.ok(delivered.has(email), `${email} accepted but not delivered`);
              } else {
                assertProviderError(failure)(result.error);
                if (failure !== 'outcome-unknown') {
                  assert.ok(!delivered.has(email), `${email} failed but delivered`);
                }
              }
            }
            if (after === 0) {
              assert.ok(
                [...results.values()].some(({ status }) => status === 'failed'),
                'the failed request should fail at least one recipient',
              );
            }
          }),
        );
      }
    }
  });

  describe('sendSingle', function () {
    it(
      'delivers the email as written, without tracking',
      withHarness(async (harness) => {
        const email = singleEmail();
        const { messageId } = await harness.provider.sendSingle(email);

        assert.ok(!/[<>]/.test(messageId));
        assert.deepEqual(harness.deliveries(), [
          {
            stream: 'gifts',
            to: email.to,
            from: email.from,
            replyTo: email.replyTo,
            subject: email.subject,
            html: email.html,
            text: email.plaintext,
            listUnsubscribe: null,
            trackOpens: false,
            deliveryTime: null,
            emailId: null,
            messageId,
          },
        ]);
      }),
    );
  });

  describe('every send method', function () {
    for (const { method, allOrNothing, send } of anySend) {
      const failures = allOrNothing ? FAILURES : [];
      for (const failure of failures) {
        it(
          `${method} throws a ${failure} EmailProviderError when its request fails that way`,
          withHarness(async (harness) => {
            harness.failSendRequest(failure, { after: 0 });

            await assert.rejects(send(harness), assertProviderError(failure));
            if (failure !== 'outcome-unknown') {
              assert.deepEqual(harness.deliveries(), []);
            }
          }),
        );
      }

      it(
        `${method} refuses to send while unconfigured`,
        withHarness(
          async (harness) => {
            assert.equal(harness.provider.isConfigured(), false);

            await assert.rejects(send(harness), assertProviderError('permanent'));
            assert.deepEqual(harness.deliveries(), []);
          },
          { configured: false },
        ),
      );
    }
  });
}
